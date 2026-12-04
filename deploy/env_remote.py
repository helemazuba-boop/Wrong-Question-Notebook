"""Runs on ECS over SSH stdin. Python 3.6+, Docker CLI and local Docker Engine."""

import concurrent.futures
import copy
import fcntl
import hashlib
import hmac
import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import quote


def docker(*args):
    proc = subprocess.run(
        ["docker"] + list(args), stdout=subprocess.PIPE, stderr=subprocess.PIPE
    )
    if proc.returncode:
        raise RuntimeError("Docker %s failed (exit %d)" % (args[0], proc.returncode))
    return proc.stdout.decode().strip()


class Engine(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect("/var/run/docker.sock")


def api(method, path, data=None, optional=False):
    conn = Engine("localhost", timeout=120)
    try:
        body = None if data is None else json.dumps(data).encode()
        conn.request(method, path, body, {"Content-Type": "application/json"})
        res = conn.getresponse()
        raw = res.read()
        if optional and res.status == 404:
            return None
        if not 200 <= res.status < 300:
            raise RuntimeError(
                "Docker Engine %s %s returned %d"
                % (method, path.split("?")[0], res.status)
            )
        return json.loads(raw) if raw else {}
    finally:
        conn.close()


def container(name):
    return api("GET", "/containers/%s/json" % quote(name, safe=""), optional=True)


def image(ref):
    return api("GET", "/images/%s/json" % quote(ref, safe=""))


def environment(conf):
    return dict(
        entry.split("=", 1) for entry in (conf.get("Env") or []) if "=" in entry
    )


def env_bytes(values):
    return "".join("%s=%s\n" % item for item in sorted(values.items())).encode()


def atomic(path, content):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=str(path.parent), delete=False) as f:
        try:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
            os.replace(f.name, str(path))
        finally:
            if os.path.exists(f.name):
                os.unlink(f.name)


def read_file(path):
    return path.read_bytes() if path.exists() else None


def endpoint_settings(old):
    result = {}
    for name, info in old["NetworkSettings"]["Networks"].items():
        settings = {
            k: info[k] for k in ("IPAMConfig", "Links", "DriverOpts") if info.get(k)
        }
        aliases = [
            a
            for a in (info.get("Aliases") or [])
            if a not in (old["Id"][:12], old["Id"])
        ]
        if aliases:
            settings["Aliases"] = aliases
        result[name] = settings
    return result


def create_config(svc, spec, old, img, release):
    if not release:
        conf = copy.deepcopy(old["Config"])
        conf["HostConfig"] = copy.deepcopy(old["HostConfig"])
        conf["NetworkingConfig"] = {"EndpointsConfig": endpoint_settings(old)}
        if conf.get("Hostname") == old["Id"][:12]:
            conf.pop("Hostname", None)
        # Preserve the backing volumes of Dockerfile VOLUME declarations as well.
        host = conf["HostConfig"]
        mounts = host.get("Mounts") or []
        binds = host.get("Binds") or []
        for mount in old.get("Mounts", []):
            dest = mount["Destination"]
            if (
                mount["Type"] == "volume"
                and not any(m.get("Target") == dest for m in mounts)
                and not any(
                    len(b.split(":")) >= 2 and b.split(":")[1] == dest for b in binds
                )
            ):
                binds.append(
                    "%s:%s:%s" % (mount["Name"], dest, "rw" if mount["RW"] else "ro")
                )
        host["Binds"] = binds
    else:
        addr, _, internal = spec["port"].rpartition(":")
        ip, _, port = addr.rpartition(":")
        binding = {internal + "/tcp": [{"HostIp": ip, "HostPort": port}]}
        conf = {
            "HostConfig": {
                "NetworkMode": spec["network"],
                "PortBindings": binding,
                "RestartPolicy": {"Name": "unless-stopped"},
            },
            "ExposedPorts": {internal + "/tcp": {}},
            "NetworkingConfig": {
                "EndpointsConfig": {
                    spec["network"]: {
                        "Aliases": ["wqn"] if svc == "app" else [spec["name"]]
                    }
                }
            },
        }
    conf["Image"] = img["Id"]
    # The Engine adds any baked image defaults absent from this projection.
    conf["Env"] = ["%s=%s" % item for item in spec["env"].items()]
    return conf


def effective(spec, img):
    vals = environment(img["Config"])
    vals.update(spec["env"])
    return vals


def preflight(req):
    reports, states, evidence = {}, {}, []
    blocks = []
    selected = req["services"]
    for svc, spec in req["specs"].items():
        old = container(spec["name"])
        if svc not in selected:
            if old:
                peer = environment(old["Config"])
                for key in spec["shared"] + spec.get("paired", []):
                    if peer.get(key, "") != spec["env"].get(key, ""):
                        blocks.append(
                            "Include %s to change shared configuration %s" % (svc, key)
                        )
                evidence.append([svc, old["Id"], old["Image"], peer])
            continue
        release = req["release"]
        if not release and not old:
            raise ValueError("Missing running container " + spec["name"])
        if old and not old["State"]["Running"] and not release:
            raise ValueError("Container is stopped: " + spec["name"])
        if old and old["HostConfig"].get("AutoRemove"):
            raise ValueError(
                "Cannot retain auto-remove container for rollback: " + spec["name"]
            )
        img = image(spec["image"] if release else old["Image"])
        actual = environment(old["Config"]) if old else {}
        want = effective(spec, img)
        changes = {
            k: ("ADD" if k not in actual else "REMOVE" if k not in want else "CHANGE")
            for k in sorted(actual.keys() | want.keys())
            if actual.get(k) != want.get(k)
        }
        if set(spec["forbidden"]) & want.keys():
            blocks.append("%s image contains forbidden runtime keys" % svc)
        label = (img["Config"].get("Labels") or {}).get(
            "cn.wqn.release.build-inputs.v1"
        )
        defaults = environment(img["Config"])
        mismatch = [
            k for k in spec["dual"] if defaults.get(k, "") != spec["env"].get(k, "")
        ]
        if label != spec["signature"] or mismatch:
            detail = ", ".join(mismatch) or (
                "base image / build secret"
                if label
                else "legacy image without build record"
            )
            blocks.append("%s requires a full release (%s)" % (svc, detail))
        path = Path(spec["file"]).expanduser()
        if not path.is_absolute():
            path = Path.home() / path
        path = path.resolve()
        if path == Path.home() / ".env.production":
            raise ValueError("Retired remote ENV path")
        before = read_file(path)
        changed_file = before != env_bytes(spec["env"])
        replace = bool(
            changes or not old or not old["State"]["Running"] or old["Image"] != img["Id"]
        )
        if release:
            # Explicit port/network changes in a full release are configuration changes too.
            desired = create_config(svc, spec, old, img, True)["HostConfig"]
            if old:
                replace |= any(
                    old["HostConfig"].get(k) != desired[k]
                    for k in ("PortBindings", "NetworkMode")
                )
        if svc == "realtime":
            host = desired if release else old["HostConfig"]
            bindings = host.get("PortBindings") or {}
            port = want.get("WQN_FLASH_PROXY_PORT") or "8080"
            if bindings and f"{port}/tcp" not in bindings:
                blocks.append("Realtime listen port must match the Docker container-side port mapping")
            if bindings and want.get("WQN_FLASH_PROXY_BIND") in ("127.0.0.1", "::1", "localhost"):
                blocks.append("Realtime with a published port must listen on a container network interface")
        visible = {
            k: [actual.get(k), want.get(k)]
            for k in changes
            if k in spec.get("visible", [])
        }
        reports[svc] = dict(
            changes=changes, visible=visible, replace=replace, file=changed_file
        )
        states[svc] = (old, img, path, before)
        evidence.append(
            [
                svc,
                old["Id"] if old else None,
                img["Id"],
                actual,
                old["HostConfig"] if old else None,
                endpoint_settings(old) if old else None,
                hashlib.sha256(before).hexdigest() if before is not None else None,
            ]
        )
    if len({s[2] for s in states.values()}) != len(states):
        raise ValueError("App and Realtime ENV destinations overlap")
    peers = [Path(s["file"]).expanduser() for s in req["specs"].values()]
    if len({(Path.home() / p).resolve() for p in peers}) != len(peers):
        raise ValueError("App and Realtime ENV destinations overlap")
    token = hmac.new(
        req["nonce"].encode(),
        json.dumps(evidence, sort_keys=True).encode(),
        hashlib.sha256,
    ).hexdigest()
    return dict(services=reports, blocked=blocks, token=token), states


def healthy(svc, target, spec, img):
    expected = effective(spec, img)
    path = "/api/health" if svc == "app" else "/health"
    port = (
        expected.get("PORT", "3000")
        if svc == "app"
        else expected.get("WQN_FLASH_PROXY_PORT", "8080")
    )
    probe = (
        "const r=require('http').get({host:'127.0.0.1',port:process.argv[1],path:process.argv[2]},"
        "s=>{s.resume();process.exitCode=s.statusCode===200?0:1});"
        "r.setTimeout(1500,()=>r.destroy());r.on('error',()=>process.exit(1))"
    )
    for _ in range(20):
        current = container(target)
        if not current or not current["State"]["Running"]:
            break
        if current["Image"] != img["Id"] or environment(current["Config"]) != expected:
            raise RuntimeError("Effective image or ENV mismatch: " + svc)
        try:
            p = subprocess.run(
                ["docker", "exec", target, "node", "-e", probe, str(port), path],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
            )
        except subprocess.TimeoutExpired:
            continue
        if p.returncode == 0:
            return
        time.sleep(1)
    raise RuntimeError("Health check failed: " + svc)


def save_record(path, record):
    atomic(path, json.dumps(record).encode())


def restore(record):
    failures = []
    legacy = record.get("legacy")
    if legacy and Path(legacy["retired"]).exists():
        os.replace(legacy["retired"], legacy["path"])
    for row in reversed(record["items"]):
        try:
            current = container(row["name"])
            candidate = container(row["candidate"])
            if candidate:
                docker("rm", "-f", candidate["Id"])
            elif current and current["Id"] != row["old"]:
                if current["Id"] != row.get("new"):
                    raise RuntimeError("container identity changed")
                docker("rm", "-f", current["Id"])
            if row["old"]:
                old = container(row["old"])
                if not old:
                    raise RuntimeError("previous container missing")
                if old["Name"].lstrip("/") != row["name"]:
                    docker("rename", row["old"], row["name"])
                if row["running"] and not old["State"]["Running"]:
                    docker("start", row["old"])
            path = Path(row["file"])
            backup = Path(row["backup"])
            if backup.exists():
                atomic(path, backup.read_bytes())
            elif path.exists():
                path.unlink()
        except Exception:
            failures.append(row["name"])
    if failures:
        raise RuntimeError("Recovery needs attention for " + ", ".join(failures))


def cleanup_committed(record):
    for item in record["items"]:
        if item["old"] and item.get("new") and container(item["old"]):
            docker("rm", item["old"])


def apply(req, record_path):
    report, states = preflight(req)
    if report["blocked"] or req["expected"] != report["token"]:
        raise ValueError(
            "Configuration or container changed since preview; review again"
        )
    pending = [s for s, r in report["services"].items() if r["replace"] or r["file"]]
    if not pending:
        return report
    folder = Path.home() / ".wqn-env-backups"
    folder.mkdir(mode=0o700, exist_ok=True)
    backup = Path(
        tempfile.mkdtemp(prefix=time.strftime("%Y%m%d-%H%M%S-"), dir=str(folder))
    )
    record = {"items": [], "committed": False}
    try:
        for svc in pending:
            old, img, path, before = states[svc]
            spec = req["specs"][svc]
            name = spec["name"]
            if before is not None:
                atomic(backup / (svc + ".env"), before)
            if old:
                atomic(backup / (svc + ".inspect.json"), json.dumps(old).encode())
            row = dict(
                name=name,
                file=str(path),
                backup=str(backup / (svc + ".env")),
                old=old["Id"] if old else None,
                running=old and old["State"]["Running"],
                candidate=name + ".next-" + backup.name,
            )
            record["items"].append(row)
            save_record(record_path, record)
            if report["services"][svc]["file"]:
                atomic(path, env_bytes(spec["env"]))
            if not report["services"][svc]["replace"]:
                continue
            conf = create_config(svc, spec, old, img, req["release"])
            new = api(
                "POST", "/containers/create?name=" + quote(row["candidate"]), conf
            )["Id"]
            row["new"] = new
            save_record(record_path, record)
            if old:
                if row["running"]:
                    docker("stop", old["Id"])
                docker("rename", old["Id"], name + ".previous-" + backup.name)
            docker("rename", new, name)
            docker("start", new)
            healthy(svc, new, spec, img)
        legacy = Path.home() / ".env.production"
        if req["release"] and legacy.is_file():
            retired = str(legacy) + ".retired-" + backup.name
            atomic(backup / "legacy.env.production", legacy.read_bytes())
            record["legacy"] = dict(path=str(legacy), retired=retired)
            save_record(record_path, record)
            legacy.chmod(0o600)
            os.replace(str(legacy), retired)
        record["committed"] = True
        save_record(record_path, record)
    except BaseException:
        restore(record)
        if record_path.exists():
            record_path.unlink()
        raise
    cleanup_committed(record)
    record_path.unlink()
    report["backup"] = str(backup)
    return report


def run(req):
    mode = req["mode"]
    if mode == "pull":

        def pull(ref):
            docker("pull", ref)
            return image(ref)["Id"]

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            return dict(zip(req["refs"], pool.map(pull, req["refs"].values())))
    if mode not in ("preview", "apply", "recover"):
        raise ValueError("Unknown transaction operation")
    record = Path.home() / ".wqn-env-transaction.json"
    if mode == "preview":
        if record.exists():
            raise RuntimeError(
                "Unfinished operation; rerun with --recover before preview"
            )
        return preflight(req)[0]
    lock = Path.home() / ".wqn-env.lock"
    with lock.open("a") as fd:
        fcntl.flock(fd, fcntl.LOCK_EX)
        if mode == "recover":
            if record.exists():
                saved = json.loads(record.read_text())
                if saved["committed"]:
                    cleanup_committed(saved)
                else:
                    restore(saved)
                record.unlink()
            return {"recovered": True}
        if record.exists():
            raise RuntimeError("Recovery required before applying a new operation")
        if req["release"]:
            for svc in req["services"]:
                network = req["specs"][svc]["network"]
                if (
                    api("GET", "/networks/" + quote(network, safe=""), optional=True)
                    is None
                ):
                    docker("network", "create", network)
        return apply(req, record)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        print(json.dumps(run(json.load(sys.stdin))))
    except (OSError, ValueError, RuntimeError, http.client.HTTPException) as exc:
        sys.exit(str(exc))
