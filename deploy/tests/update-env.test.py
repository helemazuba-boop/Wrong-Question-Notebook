#!/usr/bin/env python3
import copy
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from urllib.parse import unquote

DEPLOY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DEPLOY))
import env_remote as remote  # noqa: E402
import env_update  # noqa: E402
import release_config as config  # noqa: E402


class PolicyTests(unittest.TestCase):
    def test_local_wsl_unc_paths(self):
        distro = 'Ubuntu'
        with mock.patch.dict(os.environ, {"WSL_DISTRO_NAME": distro}):
            for prefix in (r"\wsl.localhost", r"\wsl$"):
                self.assertEqual(config.local_path(prefix + r"\Ubuntu\a b"), Path("/a b"))
            with self.assertRaises(ValueError):
                config.local_path(r"\wsl.localhost\OtherDistro\a b")

    def test_config(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "custom.env"
            p.write_text("export MODEL=old\nMODEL='new # quoted' # comment\nEMPTY=\n")
            self.assertEqual(config.read_env(p), {"MODEL": "new # quoted", "EMPTY": ""})
            self.assertEqual(config.env_path(str(p)), p)
            raw = ("worktree " + tmp + "\0HEAD 123\0\0worktree /wrong\0").encode()
            with mock.patch.object(subprocess, "check_output", return_value=raw):
                with self.assertRaises(FileNotFoundError):
                    config.env_path()
                (Path(tmp) / "web").mkdir()
                src = Path(tmp) / "web/.env.production"
                src.touch()
                self.assertEqual(config.env_path(), src)

    def test_projections_and_rotation(self):
        rules = config.policy()
        values = {k: "fixture" for k in rules}
        app = config.project(values, "app", rules)
        rt = config.project(values, "realtime", rules)
        self.assertIn("VAPID_PRIVATE_KEY", app["env"])
        self.assertNotIn("VAPID_PRIVATE_KEY", rt["env"])
        self.assertIn("WQN_OPENCODE_PROMPT_TIMEOUT_MS", app["env"])
        self.assertIn("WQN_FLASH_WEB_SEARCH_ENABLED", rt["env"])
        self.assertNotIn("WQN_FLASH_WEB_SEARCH_ENABLED", app["env"])
        for spec in (app, rt):
            self.assertNotIn("ACR_PASSWORD", spec["env"])
            self.assertNotIn("NEXT_SERVER_ACTIONS_ENCRYPTION_KEY", spec["env"])
        self.assertIn("NEXT_PUBLIC_APP_URL", app["dual"])
        self.assertFalse(set(app["dual"]) - set(rules))
        values["AI_MODEL_DIGEST"] = "other"
        self.assertEqual(
            app["signature"], config.project(values, "app", rules)["signature"]
        )
        values["NEXT_SERVER_ACTIONS_ENCRYPTION_KEY"] = "other"
        self.assertNotEqual(
            app["signature"], config.project(values, "app", rules)["signature"]
        )
        self.assertEqual(
            rt["signature"], config.project(values, "realtime", rules)["signature"]
        )
        self.assertEqual(
            config.base_image({}, "app"),
            config.base_image({"BASE_NODE_IMAGE": "node:24-alpine"}, "realtime"),
        )

    def test_no_tty_and_no_remote_for_check(self):
        with mock.patch.object(sys.stdin, "isatty", return_value=False):
            self.assertFalse(env_update.confirm())
        vals = fixture_values()
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "fixture"
            path.write_bytes(remote.env_bytes(vals))
            p = subprocess.run(
                [
                    "bash",
                    str(DEPLOY / "update-env.sh"),
                    "--check",
                    "--env-file",
                    str(path),
                ],
                capture_output=True,
                text=True,
            )
            self.assertEqual(p.returncode, 0, p.stderr)
            self.assertNotIn(vals["SUPABASE_SECRET_KEY"], p.stdout + p.stderr)


def fixture_values():
    return dict(
        DASHSCOPE_API_KEY="fixture-asr",
        CRON_SECRET="fixture-cron",
        PROBLEM_REVIEW_PROJECTION_SECRET="fixture-review",
        WQN_ESP32_AI_AUDIO_URL_SECRET="fixture-audio",
        WQN_ESP32_AI_PUBLIC_BASE_URL="https://ci.invalid",
        NEXT_PUBLIC_SUPABASE_URL="https://ci.invalid",
        SUPABASE_URL="https://ci.invalid",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_OR_ANON_KEY="sb_publishable_ci",
        SITE_URL="https://ci.invalid",
        WQN_SUPABASE_EXPECTED_HOST="ci.invalid",
        SUPABASE_SECRET_KEY="fixture-private-server",
        WQN_REALTIME_PROXY_SECRET="fixture-private-shared",
        WQN_INTERNAL_API_ALLOWED_HOST="wqn",
        WQN_INTERNAL_API_BASE="http://wqn:3000",
        STEP_API_KEY="fixture-private-step",
        NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="fixture-private-build",
    )


class TransactionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mock("container", self.container)
        self.mock("image", lambda ref: copy.deepcopy(self.images[ref]))
        self.mock("api", self.api)
        self.mock("docker", self.docker)
        self.mock("healthy", self.healthy)
        patch = mock.patch.object(Path, "home", return_value=self.root)
        patch.start()
        self.addCleanup(patch.stop)
        self.calls = []
        self.images = {}
        self.containers = {}
        self.fail = None
        self.vals = fixture_values()
        self.rules = config.policy()
        self.req = dict(
            mode="preview",
            nonce="fixture",
            release=False,
            services=["app", "realtime"],
            specs={},
        )
        for svc in self.req["services"]:
            spec = config.project(self.vals, svc, self.rules)
            spec.update(
                name=svc,
                file=".env." + svc,
                port="127.0.0.1:3333:3000" if svc == "app" else "127.0.0.1:8888:8080",
                network="suite",
                image=None,
            )
            self.req["specs"][svc] = spec
            img = {
                "Id": "image-" + svc,
                "Config": {
                    "Env": ["PATH=/bin"]
                    + [key + "=" + spec["env"].get(key, "") for key in spec["dual"]],
                    "Labels": {config.LABEL: spec["signature"]},
                },
            }
            self.images[img["Id"]] = img
            conf = remote.create_config(svc, spec, None, img, True)
            self.insert("old-" + svc, svc, conf)
            (self.root / spec["file"]).write_bytes(remote.env_bytes(spec["env"]))

    def mock(self, name, fn):
        p = mock.patch.object(remote, name, side_effect=fn)
        p.start()
        self.addCleanup(p.stop)

    def insert(self, id_, name, conf):
        vals = remote.environment(self.images[conf["Image"]]["Config"])
        vals.update(remote.environment(conf))
        self.containers[id_] = dict(
            Id=id_,
            Name="/" + name,
            Image=conf["Image"],
            State={"Running": True},
            Mounts=[],
            NetworkSettings={"Networks": {"suite": {"Aliases": ["service"]}}},
            HostConfig=conf["HostConfig"],
            Config={"Env": ["%s=%s" % t for t in vals.items()]},
        )

    def container(self, name):
        return next(
            (
                copy.deepcopy(c)
                for c in self.containers.values()
                if name in (c["Id"], c["Name"][1:])
            ),
            None,
        )

    def api(self, method, path, conf=None, optional=False):
        if path.startswith("/networks/"):
            return {"Id": "suite"}
        self.assertEqual(method, "POST")
        name = unquote(path.split("name=")[1])
        new = "new-%s" % len(self.calls)
        self.calls.append(("create", name.split(".next-")[0]))
        self.insert(new, name, conf)
        return {"Id": new}

    def docker(self, cmd, *args):
        self.calls.append((cmd, *args))
        obj = self.container(args[-1] if cmd == "rm" else args[0])
        if cmd in ("stop", "start"):
            self.containers[obj["Id"]]["State"]["Running"] = cmd == "start"
        elif cmd == "rename":
            self.containers[obj["Id"]]["Name"] = "/" + args[1]
        elif cmd == "rm":
            del self.containers[obj["Id"]]
        else:
            raise AssertionError("Unexpected Docker command: " + cmd)

    def healthy(self, svc, id_, spec, img):
        self.assertEqual(
            remote.environment(self.container(id_)["Config"]),
            remote.effective(spec, img),
        )
        if svc == self.fail:
            raise RuntimeError("unhealthy")

    def apply(self):
        self.req["mode"] = "preview"
        preview = remote.run(self.req)
        self.assertFalse(preview["blocked"], preview["blocked"])
        self.req.update(mode="apply", expected=preview["token"])
        return remote.run(self.req)

    def test_no_changes_and_env_file_only(self):
        self.apply()
        (self.root / ".env.app").unlink()
        self.apply()
        self.assertTrue((self.root / ".env.app").is_file())
        self.assertEqual(self.calls, [])

    def test_one_service_each_and_retry(self):
        for svc in self.req["services"]:
            self.req["specs"][svc]["env"][
                "LOG_LEVEL" if svc == "realtime" else "AI_MODEL_DIGEST"
            ] = "updated"
            self.apply()
            self.apply()
        self.assertEqual(
            [c for c in self.calls if c[0] == "create"],
            [("create", "app"), ("create", "realtime")],
        )

    def test_second_service_failure_restores_both(self):
        for spec in self.req["specs"].values():
            spec["env"]["WQN_REALTIME_PROXY_SECRET"] = "new secret"
        self.fail = "realtime"
        with self.assertRaisesRegex(RuntimeError, "unhealthy"):
            self.apply()
        for svc in self.req["services"]:
            self.assertEqual(self.container(svc)["Id"], "old-" + svc)
            self.assertTrue(self.container(svc)["State"]["Running"])
            self.assertNotIn(b"new secret", (self.root / (".env." + svc)).read_bytes())

    def test_stale_preview(self):
        old = remote.run(self.req)
        self.containers["old-app"]["Config"]["Env"].append("EXTRA=changed")
        self.req.update(mode="apply", expected=old["token"])
        with self.assertRaisesRegex(ValueError, "changed since preview"):
            remote.run(self.req)
        self.assertFalse(self.calls)

    def test_shared_and_build_guards(self):
        self.req["services"] = ["app"]
        self.req["specs"]["realtime"]["env"]["WQN_REALTIME_PROXY_SECRET"] = "other"
        self.assertTrue(remote.run(self.req)["blocked"])
        self.req["services"] = ["app", "realtime"]
        self.images["image-app"]["Config"]["Labels"].clear()
        self.assertTrue(remote.run(self.req)["blocked"])
        self.assertFalse(self.calls)

    def test_image_defaults_must_match_even_with_expected_label(self):
        self.images["image-app"]["Config"]["Env"].append(
            "SITE_URL=https://stale.invalid"
        )
        self.assertIn("SITE_URL", " ".join(remote.run(self.req)["blocked"]))
        self.assertFalse(self.calls)

    def test_realtime_hot_update_preserves_existing_port_mapping(self):
        self.req["specs"]["realtime"]["env"]["WQN_FLASH_PROXY_PORT"] = "8081"
        self.assertIn("port mapping", " ".join(remote.run(self.req)["blocked"]))
        self.assertFalse(self.calls)

    def test_full_release_recovers_stopped_target_with_same_image(self):
        self.req["release"] = True
        for service, spec in self.req["specs"].items():
            spec["image"] = "image-" + service
        self.containers["old-app"]["State"]["Running"] = False
        self.apply()
        self.assertEqual(
            [call for call in self.calls if call[0] == "create"], [("create", "app")]
        )
        self.assertTrue(self.container("app")["State"]["Running"])

    def test_release_uses_new_images_once(self):
        self.req["release"] = True
        for s in self.req["services"]:
            spec = self.req["specs"][s]
            img = copy.deepcopy(self.images["image-" + s])
            img["Id"] += "-v2"
            self.images[img["Id"]] = img
            spec["image"] = img["Id"]
        self.apply()
        self.apply()
        self.assertEqual(
            [c for c in self.calls if c[0] == "create"],
            [("create", "app"), ("create", "realtime")],
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
