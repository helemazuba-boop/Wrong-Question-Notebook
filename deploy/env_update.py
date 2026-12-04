"""Standalone client for env updates and the final phase of a Web release."""

import argparse
import json
import os
import secrets
import shlex
import subprocess
import sys
import termios
import tty
from pathlib import Path

from release_config import (
    DEPLOY,
    env_path,
    policy,
    project,
    read_env,
    render_compose,
    validate,
)


def remote(host, req):
    command = "python3 -c " + shlex.quote((DEPLOY / "env_remote.py").read_text())
    result = subprocess.run(
        ["ssh", "-T", "-o", "BatchMode=yes", "--", host, command],
        input=json.dumps(req),
        stdout=subprocess.PIPE,
        text=True,
    )
    if result.returncode:
        raise RuntimeError("Remote %s failed (%d)" % (req["mode"], result.returncode))
    return json.loads(result.stdout)


def confirm():
    if not sys.stdin.isatty():
        return False
    yes = False
    fd = sys.stdin.fileno()
    settings = termios.tcgetattr(fd)
    try:
        import select

        tty.setcbreak(fd)
        while True:
            print(
                "\rApply changes?  "
                + (" No   [Yes]" if yes else "[No]   Yes")
                + "   arrows/Tab + Enter, Esc cancels",
                end="",
                flush=True,
            )
            key = os.read(fd, 1)
            if key in (b"\r", b"\n", b""):
                return bool(key) and yes
            if key == b"\x1b":
                if not select.select([fd], [], [], 0.15)[0] or os.read(fd, 1) != b"[":
                    return False
                if not select.select([fd], [], [], 0.15)[0]:
                    return False
                yes = os.read(fd, 1) in (b"C", b"B")
            elif key in (b"\t", b" "):
                yes = not yes
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, settings)
        print()


def display(report):
    for svc, row in report["services"].items():
        action = (
            "replace once"
            if row["replace"]
            else ("sync ENV file only" if row["file"] else "unchanged")
        )
        print("%s: %s" % (svc, action))
        for key, change in row["changes"].items():
            pair = row.get("visible", {}).get(key)
            detail = (
                "  [hidden]"
                if pair is None
                else "  %s -> %s" % tuple(json.dumps(v) for v in pair)
            )
            print("  %-6s %s%s" % (change, key, detail))
    for issue in report["blocked"]:
        print("BLOCKED: " + issue, file=sys.stderr)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--env-file", default=os.environ.get("WQN_ENV_FILE"))
    parser.add_argument(
        "--ssh-host", default=os.environ.get("WQN_ENV_SSH_HOST", "aliyun")
    )
    parser.add_argument("--service", choices=["app", "realtime", "all"], default="all")
    mode = parser.add_mutually_exclusive_group()
    for flag in ("check", "preview", "recover", "yes"):
        mode.add_argument("--" + flag, action="store_true")
    mode.add_argument(
        "--render-compose",
        type=Path,
        metavar="NEW_DIRECTORY",
        help="Write private Compose inputs locally",
    )
    parser.add_argument("--release", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--built-from", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--network", default="wqn-runtime")
    for svc, name, port in (
        ("app", "wqn-app", "127.0.0.1:3000:3000"),
        ("realtime", "wqn-realtime", "127.0.0.1:8080:8080"),
    ):
        parser.add_argument("--%s-container" % svc, default=name)
        parser.add_argument("--%s-file" % svc, default=".env." + name)
        parser.add_argument("--%s-port" % svc, default=port)
        parser.add_argument("--%s-image" % svc)
    args = parser.parse_args()
    if args.recover:
        if confirm():
            remote(args.ssh_host, {"mode": "recover"})
            print("Recovery complete")
        return
    path = env_path(args.env_file)
    print(
        "Source tree: %s\nENV source (%s): %s"
        % (DEPLOY.parent, "explicit" if args.env_file else "main worktree", path),
        flush=True,
    )
    services = ["app", "realtime"] if args.service == "all" else [args.service]
    rules = policy()
    values = read_env(path)
    validate(values, services, rules)
    if args.render_compose:
        if args.service != "all":
            raise ValueError("Render both services together for Compose")
        render_compose(args.render_compose, values, rules)
        return
    if args.check:
        print("Validated " + ", ".join(services))
        return
    refs = {}
    if args.release:
        refs = {s: getattr(args, s + "_image") for s in services}
        if not all(refs.values()):
            raise ValueError("Release requires an image for each selected service")
        refs = remote(args.ssh_host, dict(mode="pull", refs=refs))
        # Fetch the source again after build, push and pull, before the switch.
        values = read_env(path)
        validate(values, services, rules)
    elif any((args.app_image, args.realtime_image, args.built_from)):
        raise ValueError("Image selection is only supported for a release")
    specs = {}
    for svc in ("app", "realtime"):
        spec = project(values, svc, rules)
        spec.update(
            name=getattr(args, svc + "_container"),
            file=getattr(args, svc + "_file"),
            port=getattr(args, svc + "_port"),
            network=args.network,
            image=refs.get(svc),
            paired=["NEXT_PUBLIC_SUPABASE_URL" if svc == "app" else "SUPABASE_URL"],
        )
        if svc not in services:
            peer_url = spec["paired"][0]
            counterpart = "SUPABASE_URL" if svc == "app" else "NEXT_PUBLIC_SUPABASE_URL"
            spec["env"][peer_url] = values.get(peer_url) or values.get(counterpart, "")
            allowed = set(spec["shared"] + spec["paired"])
            spec["env"] = {k: v for k, v in spec["env"].items() if k in allowed}
        elif (
            args.built_from
            and project(read_env(args.built_from), svc, rules)["signature"]
            != spec["signature"]
        ):
            raise ValueError("Build inputs changed during release; rebuild " + svc)
        specs[svc] = spec
    req = dict(
        mode="preview",
        services=services,
        specs=specs,
        release=args.release,
        nonce=secrets.token_hex(32),
    )
    report = remote(args.ssh_host, req)
    display(report)
    if report["blocked"]:
        raise ValueError("Resolve the blocked configuration before applying")
    if args.preview or not any(
        row["replace"] or row["file"] for row in report["services"].values()
    ):
        return
    if not (args.release or args.yes or confirm()):
        print("Cancelled")
        return
    if read_env(path) != values:
        raise ValueError("ENV changed after preview; review again")
    req.update(mode="apply", expected=report["token"])
    done = remote(args.ssh_host, req)
    print("Applied. Configuration backup: " + done["backup"])


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
