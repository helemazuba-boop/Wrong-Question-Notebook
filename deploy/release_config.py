"""Resolve and read the release inputs. No dotenv file is executed as code."""

import hashlib
import hmac
import json
import os
import re
import subprocess
import sys
from pathlib import Path

DEPLOY = Path(__file__).resolve().parent
ROOT = DEPLOY.parent
LABEL = "cn.wqn.release.build-inputs.v1"


def local_path(value):
    unc = re.fullmatch(
        r"/+(?:wsl[.]localhost|wsl[$])/([^/]+)(/.*)?",
        value.replace(chr(92), "/"),
        re.IGNORECASE,
    )
    if unc:
        distro = os.environ.get("WSL_DISTRO_NAME", "Ubuntu")
        if unc[1].casefold() != distro.casefold():
            raise ValueError("Windows path uses a different WSL distribution")
        value = unc[2] or "/"
    elif re.match(r"^[A-Za-z]:", value):
        value = subprocess.check_output(["wslpath", "-u", value], text=True).strip()
    return Path(value).expanduser()


def env_path(override=None):
    if override:
        return local_path(override).resolve(strict=True)
    trees = subprocess.check_output(
        ["git", "-C", str(ROOT), "worktree", "list", "--porcelain", "-z"]
    )
    main = Path(os.fsdecode(trees.split(b"\0", 1)[0][len(b"worktree ") :]))
    return (main / "web/.env.production").resolve(strict=True)


def read_env(path):
    result = {}
    for n, raw in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        m = re.fullmatch(r"(?:export\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*=\s*(.*)", line)
        if not m:
            raise ValueError("Malformed ENV at line %d" % n)
        key, value = m.groups()
        # Match legacy release semantics for deployed files containing repeated keys: last wins.
        if value.startswith(("'", '"')):
            quoted = re.fullmatch(r"""(['"])(.*)\1(?:\s+#.*)?""", value)
            if not quoted:
                raise ValueError("Invalid quoted value for %s at line %d" % (key, n))
            value = quoted[2]
        else:
            value = re.sub(r"\s+#.*$", "", value).rstrip()
        if "\0" in value:
            raise ValueError("Invalid ENV character in %s" % key)
        result[key] = value
    return result


def nul_pairs(values):
    return b"".join((k + "\0" + v + "\0").encode() for k, v in values.items())


def policy():
    out = subprocess.check_output(
        [
            "bash",
            "-c",
            'source "$1"; env_policy',
            "policy",
            str(DEPLOY / "release-env-policy.sh"),
        ],
        text=True,
    )
    rows = {}
    for line in out.splitlines():
        key, owner, *flags = line.split()
        if key in rows:
            raise ValueError("Duplicate policy entry: " + key)
        rows[key] = (owner, flags)
    return rows


def base_image(values, service):
    ref = values.get("BASE_NODE_IMAGE", "")
    if ref in (
        "",
        "node:24-alpine",
        "docker.io/node:24-alpine",
        "docker.io/library/node:24-alpine",
    ):
        name = "Dockerfile" if service == "app" else "Dockerfile.realtime"
        return re.search(
            r"^ARG BASE_NODE_IMAGE=(\S+)$",
            (ROOT / "web" / name).read_text(),
            re.MULTILINE,
        )[1]
    return ref


def secret_version(values):
    return hmac.new(
        values.get("NEXT_SERVER_ACTIONS_ENCRYPTION_KEY", "").encode(),
        b"wqn/server-actions/build/v1",
        hashlib.sha256,
    ).hexdigest()


def project(values, service, rules):
    runtime = {}
    dual = []
    visible = []
    shared = []
    forbidden = []
    required = []
    inputs = {"base": base_image(values, service)}
    for key, (owner, flags) in rules.items():
        if owner in (service, "both"):
            if "visible" in flags:
                visible.append(key)
            if values.get(key):
                runtime[key] = values[key]
            if "required" in flags:
                required.append(key)
        elif owner != "image-default":
            forbidden.append(key)
        if owner == "both":
            shared.append(key)
        if service == "app" and "app-build" in flags:
            dual.append(key)
            inputs[key] = values.get(key, "")
    if service == "app":
        inputs["secret_version"] = secret_version(values)
    signature = hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()
    return dict(
        env=runtime,
        dual=dual,
        visible=visible,
        shared=shared,
        required=required,
        forbidden=forbidden,
        signature=signature,
    )


def render_compose(directory, values, rules):
    """Materialize derived inputs in a fresh private directory outside the image context."""
    directory = directory.resolve()
    if (ROOT / "web") in (directory, *directory.parents):
        raise ValueError("Choose a Compose output directory outside web/")
    if not values.get("NEXT_SERVER_ACTIONS_ENCRYPTION_KEY"):
        raise ValueError("Compose build requires NEXT_SERVER_ACTIONS_ENCRYPTION_KEY")
    os.umask(0o077)
    directory.mkdir(mode=0o700)
    override = {
        "services": {},
        "secrets": {
            "next_server_actions_encryption_key": {
                "file": str(directory / "actions.key")
            }
        },
    }
    (directory / "actions.key").write_text(values["NEXT_SERVER_ACTIONS_ENCRYPTION_KEY"])
    for svc, name in (("app", "wqn"), ("realtime", "wqn-realtime")):
        spec = project(values, svc, rules)
        (directory / (svc + ".env")).write_text(
            "".join("%s=%s\n" % item for item in sorted(spec["env"].items()))
        )
        args = {key: values.get(key, "").replace("$", "$$") for key in spec["dual"]}
        args["BASE_NODE_IMAGE"] = base_image(values, svc)
        if svc == "app":
            args["WQN_BUILD_SECRET_VERSION"] = secret_version(values)
        override["services"][name] = {
            "build": {"args": args, "labels": {LABEL: spec["signature"]}}
        }
    (directory / "inputs.json").write_text(json.dumps(override, indent=2))
    print("Rendered private Compose inputs in", directory)


def validate(values, services, rules):
    code = r"""
set -euo pipefail
source "$1"
declare -A cfg=()
while IFS= read -r -d '' key && IFS= read -r -d '' value; do cfg["$key"]="$value"; done
getv() { printf %s "${cfg[$1]-}"; }
hasv() { [[ -v "cfg[$1]" ]]; }
shift
for service do
  if [[ "$service" == app ]]; then validate_opencode_runtime_policy; fi
done
validate_supabase_runtime_policy
"""
    checked = dict(values)
    # Validate a service-only override without requiring unrelated credentials.
    if list(services) == ["realtime"]:
        checked.setdefault("NEXT_PUBLIC_SUPABASE_URL", values.get("SUPABASE_URL", ""))
    elif list(services) == ["app"]:
        checked.setdefault("SUPABASE_URL", values.get("NEXT_PUBLIC_SUPABASE_URL", ""))
    subprocess.run(
        [
            "bash",
            "-c",
            code,
            "policy",
            str(DEPLOY / "release-env-policy.sh"),
            *services,
        ],
        input=nul_pairs(checked),
        check=True,
    )
    for svc in services:
        for key in project(values, svc, rules)["required"]:
            if not values.get(key) or re.search(
                r"replace[_-]me|your_.+_here|example\.invalid",
                values[key],
                re.IGNORECASE,
            ):
                raise ValueError("Missing/placeholder required %s key: %s" % (svc, key))
    historical = sorted(k for k in values if rules.get(k, (None,))[0] == "retired")
    if historical:
        print(
            "Retired inputs (not delivered): " + ", ".join(historical), file=sys.stderr
        )
    unknown = sorted(values.keys() - rules.keys())
    bad = [k for k in unknown if k.startswith("WQN_OPENCODE_")]
    if bad:
        raise ValueError("Unsupported OpenCode keys: " + ", ".join(bad))
    if unknown:
        print(
            "Outside managed App/Realtime policy (not delivered): "
            + ", ".join(unknown),
            file=sys.stderr,
        )


if __name__ == "__main__":
    try:
        cmd, *args = sys.argv[1:]
        if cmd == "path":
            print(env_path(args[0] if args else None))
        else:
            values = read_env(Path(args[0]))
            if cmd == "nul":
                sys.stdout.buffer.write(nul_pairs(values))
            elif cmd == "base":
                print(base_image(values, args[1]))
            elif cmd == "secret-version":
                print(secret_version(values))
            elif cmd == "signature":
                print(project(values, args[1], policy())["signature"])
            else:
                raise ValueError("Unknown configuration command")
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
