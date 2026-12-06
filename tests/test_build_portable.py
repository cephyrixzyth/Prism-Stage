import importlib.util
import os
import stat
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "build_portable", Path(__file__).resolve().parents[1] / "tools" / "build-portable.py",
)
portable = importlib.util.module_from_spec(spec)
spec.loader.exec_module(portable)


class PortableLauncherTests(unittest.TestCase):
    def test_windows_checkout_packages_unix_launcher_with_lf_and_mode(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source"
            release = Path(directory) / "release"
            source.mkdir()
            release.mkdir()
            command = "Launch Prism Stage.command"
            script = b"#!/bin/sh\r\nexec python3 launch.py\r\n"
            expected = b"#!/bin/sh\nexec python3 launch.py\n"
            (source / command).write_bytes(script)
            (source / command).chmod(0o644)
            (release / portable.START).write_text('<a href="prism-stage">Studio</a>', encoding="utf-8")
            with patch.object(portable, "REPO", source):
                portable.copy_studio(release, [command])
                portable.write_zip(release, [command])
                portable.write_manifest(release)
                self.assertEqual(portable.check(release, [command]), [])
            installed = release / portable.STUDIO / command
            self.assertEqual(installed.read_bytes(), expected)
            if os.name == "posix":
                self.assertEqual(stat.S_IMODE(installed.stat().st_mode), 0o755)
            with zipfile.ZipFile(release / portable.ZIP_NAME) as archive:
                info = archive.getinfo(f"{portable.STUDIO}/{command}")
                self.assertEqual(info.create_system, 3)
                self.assertEqual(stat.S_IMODE(info.external_attr >> 16), 0o755)
                self.assertEqual(archive.read(info), expected)
