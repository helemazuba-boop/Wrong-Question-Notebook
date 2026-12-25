"""Execute the native release entry against a recording Docker/SSH transport."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

DEPLOY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DEPLOY))
from release_config import policy  # noqa: E402

DOCKER = """#!/usr/bin/env python3
import json,os,sys
from pathlib import Path
args=sys.argv[1:]
folder=Path(os.environ["WQN_TEST_TMP"])
if args[:2]==["buildx","build"]:
    (folder / ("app-build" if args[args.index("-f")+1].endswith("Dockerfile") else "rt-build")).write_text(json.dumps(args))
    Path(args[args.index("--metadata-file")+1]).write_text(json.dumps({"containerimage.digest":"sha256:"+"a"*64}))
    if args[args.index("-f")+1].endswith("Dockerfile"):
        with (folder/"source.env").open("a") as f:
            print(os.environ["WQN_TEST_EDIT"],file=f)
elif args[:1]==["login"]:
    sys.stdin.read()
"""
SSH = """#!/usr/bin/env python3
import json,os,sys
from pathlib import Path
req=json.load(sys.stdin)
folder=Path(os.environ["WQN_TEST_TMP"])
mode=req["mode"]
(folder/mode).write_text(json.dumps(req))
if mode=="pull":
    print(json.dumps({s:"image-id-"+s for s in req["refs"]}))
elif mode=="preview":
    print(json.dumps(dict(token="review",blocked=[],services={s:dict(changes={},replace=True,file=True) for s in req["services"]})))
elif mode=="apply":
    print(json.dumps({"backup":"fixture-backup"}))
else:
    sys.exit(1)
"""


class FlowTests(unittest.TestCase):
    def release(self, edit):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        tmp = Path(directory.name)
        for cmd, source in (("docker", DOCKER), ("ssh", SSH)):
            path = tmp / cmd
            path.write_text(source)
            path.chmod(0o700)
        cfg = {
            k: "fixture"
            for k, (owner, flags) in policy().items()
            if "required" in flags or owner == "registry"
        }
        cfg.update(
            NEXT_PUBLIC_SUPABASE_URL="https://ci.invalid",
            SUPABASE_URL="https://ci.invalid",
            WQN_SUPABASE_EXPECTED_HOST="ci.invalid",
            SITE_URL="https://ci.invalid",
            NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="private-test-key",
            ACR_PASSWORD="private-test-password",
        )
        source = tmp / "source.env"
        source.write_text("".join("%s=%s\n" % t for t in cfg.items()))
        env = dict(
            os.environ,
            PATH=str(tmp) + ":" + os.environ["PATH"],
            WQN_TEST_TMP=str(tmp),
            WQN_TEST_EDIT=edit,
            XDG_CACHE_HOME=str(tmp / "cache"),
        )
        proc = subprocess.run(
            ["bash", str(DEPLOY / "release.sh"), "--env-file", str(source), "fixture"],
            env=env,
            capture_output=True,
            text=True,
        )
        self.assertNotIn("private-test", proc.stdout + proc.stderr)
        return tmp, proc

    def test_latest_runtime_and_digest(self):
        tmp, proc = self.release("AI_MODEL_DIGEST=updated")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        params = json.loads((tmp / "apply").read_text())
        self.assertEqual(params["specs"]["app"]["env"]["AI_MODEL_DIGEST"], "updated")
        self.assertNotIn("ACR_PASSWORD", json.dumps(params["specs"]["app"]["env"]))
        self.assertIn("@sha256:", json.loads((tmp / "pull").read_text())["refs"]["app"])
        for service in ("app-build", "rt-build"):
            args = json.loads((tmp / service).read_text())
            self.assertTrue(
                any(
                    a.startswith("BASE_NODE_IMAGE=node:24-alpine")
                    and "@sha256:" in a
                    for a in args
                )
            )
        self.assertIn("WQN_BUILD_SECRET_VERSION=", (tmp / "app-build").read_text())

    def test_dual_change_aborts_before_switch(self):
        tmp, proc = self.release("NEXT_PUBLIC_APP_URL=https://new.invalid")
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("Build inputs changed", proc.stderr)
        self.assertFalse((tmp / "apply").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
