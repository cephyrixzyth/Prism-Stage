"""Tempo followers (Ableton Link, Pro DJ Link) and video outputs (NDI, Spout, Syphon).

Run with  python3 -m unittest tests/test_sync_video.py  (tests/sync-video.test.mjs runs it too).
No real Link session, CDJ or NDI runtime is needed: the native pieces are faked.
"""
import ctypes
import pathlib
import socket
import sys
import threading
import time
import unittest
from unittest.mock import patch
from bridge import parse_dmx_frame

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import tempo_sync  # noqa: E402
import video_out  # noqa: E402
from bridge import clean_command, osc_to_command  # noqa: E402


def beat_packet(player=2, bpm=128.0, pitch=1.0, beat_in_bar=1, name=b"CDJ-3000", next_beat=468):
    p = bytearray(0x60)
    p[0:10] = tempo_sync.PRODJLINK_MAGIC
    p[0x0A] = 0x28
    p[0x0B:0x0B + len(name)] = name
    p[0x1F] = 1
    p[0x21] = player
    p[0x22:0x24] = (0x3C).to_bytes(2, "big")
    p[0x24:0x28] = next_beat.to_bytes(4, "big")
    p[0x3C:0x54] = b"\xff" * 0x18
    p[0x54:0x58] = int(pitch * 0x100000).to_bytes(4, "big")
    p[0x5A:0x5C] = int(round(bpm * 100)).to_bytes(2, "big")
    p[0x5C] = beat_in_bar
    p[0x5F] = player
    return bytes(p)


def free_port(kind=socket.SOCK_DGRAM):
    s = socket.socket(socket.AF_INET, kind)
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class DmxFrameTests(unittest.TestCase):
    def test_full_patch_and_retired_universes(self):
        frame = b"".join(i.to_bytes(2, "big") + b"\x02\x00" + bytes(512) for i in range(256))
        self.assertEqual(len(parse_dmx_frame(frame)), 256)
        self.assertIsNone(parse_dmx_frame(frame + frame[:516]))


class ProDjLinkTests(unittest.TestCase):
    def test_parse_beat_packet(self):
        beat = tempo_sync.parse_beat_packet(beat_packet(bpm=126.0, pitch=1.02, beat_in_bar=3))
        self.assertEqual(beat["player"], 2)
        self.assertEqual(beat["name"], "CDJ-3000")
        self.assertAlmostEqual(beat["bpm"], 128.52, places=1)
        self.assertAlmostEqual(beat["pitch"], 2.0, places=1)
        self.assertEqual(beat["beatInBar"], 3)
        self.assertIsNone(tempo_sync.parse_beat_packet(b"nope" * 30))
        self.assertIsNone(tempo_sync.parse_beat_packet(beat_packet()[:0x50]))
        status = bytearray(beat_packet())
        status[0x0A] = 0x0A
        self.assertIsNone(tempo_sync.parse_beat_packet(bytes(status)))

    def test_counter_follows_bars(self):
        counter = tempo_sync.BeatCounter()
        t = 100.0
        counts = []
        for i in range(10):
            counts.append(counter.tick(i % 4 + 1, 120, t + i * 0.5, 1))
        self.assertEqual([c % 4 for c in counts], [i % 4 for i in range(10)])
        self.assertEqual(counts, list(range(counts[0], counts[0] + 10)))
        # A dropped packet still counts the missing beat.
        nxt = counter.tick(4, 120, t + 11 * 0.5, 1)
        self.assertEqual(nxt, counts[-1] + 2)
        # The player re-cues to beat 1 mid-bar: the count jumps to the bar position.
        again = counter.tick(1, 120, t + 12 * 0.5, 1)
        self.assertEqual(again % 4, 0)
        self.assertGreater(again, nxt)

    def test_follower_over_udp(self):
        port = free_port()
        got = []
        follower = tempo_sync.ProDjLinkFollower(got.append, player=0, port=port, status_port=0)
        self.assertTrue(follower.start(), follower.error)
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as out:
                out.bind(("127.0.0.1", 0))
                # Exercise one packet at a time so the receiver can acknowledge
                # it before the next packet or the sender closes.
                for player, bpm, beat_in_bar in ((3, 124.0, 2), (1, 90.0, 1)):
                    out.sendto(beat_packet(player=player, bpm=bpm, beat_in_bar=beat_in_bar), ("127.0.0.1", port))
                    deadline = time.monotonic() + 2
                    while player not in follower.devices and time.monotonic() < deadline:
                        time.sleep(0.02)
                    self.assertIn(player, follower.devices)
        finally:
            follower.stop()
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0]["source"], "djlink")
        self.assertEqual(got[0]["player"], 3)
        self.assertAlmostEqual(got[0]["bpm"], 124.0)
        self.assertEqual(int(got[0]["beat"]) % 4, 1)
        self.assertEqual(sorted(follower.devices), [1, 3])

    def test_chosen_player(self):
        got = []
        follower = tempo_sync.ProDjLinkFollower(got.append, player=1)
        follower.handle(beat_packet(player=3), now=1.0)
        follower.handle(beat_packet(player=1, bpm=100), now=1.1)
        self.assertEqual([g["player"] for g in got], [1])


def status_packet(player=1, master=False, playing=True):
    p = bytearray(0xD4)
    p[0:10] = tempo_sync.PRODJLINK_MAGIC
    p[0x0A] = 0x0A
    p[0x21] = player
    p[0x89] = (tempo_sync.STATUS_MASTER if master else 0) | (tempo_sync.STATUS_PLAYING if playing else 0)
    return bytes(p)


class FollowMasterTests(unittest.TestCase):
    def test_parse_status(self):
        s = tempo_sync.parse_status_packet(status_packet(player=2, master=True))
        self.assertEqual((s["player"], s["master"], s["playing"]), (2, True, True))
        self.assertIsNone(tempo_sync.parse_status_packet(beat_packet()))

    def test_auto_follows_master(self):
        got = []
        f = tempo_sync.ProDjLinkFollower(got.append, player=0, status_port=0)
        # Deck 1 starts first, deck 2 joins; without status, auto stays on deck 1.
        f.handle(beat_packet(player=1, bpm=124), now=1.0)
        f.handle(beat_packet(player=2, bpm=128), now=1.2)
        self.assertEqual([g["player"] for g in got], [1])
        # Deck 2 becomes tempo master: auto switches to it and ignores deck 1.
        f.handle_status(status_packet(player=2, master=True), now=1.3)
        f.handle(beat_packet(player=1, bpm=124), now=1.45)
        f.handle(beat_packet(player=2, bpm=128), now=1.65)
        self.assertEqual([g["player"] for g in got], [1, 2])
        self.assertEqual(got[-1]["master"], 2)
        # Master stops reporting: after a while auto falls back to whoever beats.
        f.handle(beat_packet(player=1, bpm=124), now=10.0)
        self.assertEqual(got[-1]["player"], 1)


class LightsAdapterTests(unittest.TestCase):
    def test_hub_closes_default_output_socket(self):
        from bridge import Hub
        hub = Hub(4863)
        hub.close()
        self.assertEqual(hub.out_sock.fileno(), -1)

    def test_broadcast_for(self):
        import bridge
        self.assertEqual(bridge.broadcast_for(""), "255.255.255.255")
        self.assertEqual(bridge.broadcast_for("2.0.0.10"), "2.255.255.255")
        self.assertEqual(bridge.broadcast_for("10.1.2.3"), "10.255.255.255")
        self.assertEqual(bridge.broadcast_for("192.168.1.20"), "192.168.1.255")

    def test_dmx_acknowledges_only_successful_universes_and_continues_after_errors(self):
        import bridge

        class OutputSocket:
            unavailable = {2}

            def __init__(self):
                self.sent = []

            def sendto(self, packet, target):
                universe = packet[113] * 256 + packet[114]
                if universe in self.unavailable:
                    raise OSError("Simulated network failure for universe 2")
                self.sent.append((universe, packet[-3:], target))

        hub = bridge.Hub(4863)
        self.addCleanup(hub.close)
        hub.configure({"dmx": {"protocol": "sacn"}})
        output = OutputSocket()
        frame = [(0, b"abc"), (1, b"def"), (2, b"\0" * 512), (3, b"ghi")]
        with patch.object(hub, "dmx_socket", return_value=(output, "")):
            first = hub.send_dmx(frame)
            self.assertEqual(output.sent, [(1, b"def", ("239.255.0.1", 5568)), (3, b"ghi", ("239.255.0.3", 5568))])
            self.assertEqual(first["sent"], [1, 3])
            self.assertFalse(first["ok"])
            self.assertIn("universe 0", first["error"])
            self.assertIn("network failure for universe 2", first["error"])
            output.unavailable.clear()
            second = hub.send_dmx([frame[2]])
            self.assertEqual(output.sent[-1], (2, b"\0" * 3, ("239.255.0.2", 5568)))
            self.assertEqual(second, {"ok": True, "error": "", "sent": [2]})

    def test_adapter_socket(self):
        import bridge
        hub = bridge.Hub(4863)
        try:
            hub.configure({"dmx": {"protocol": "artnet", "host": "127.0.0.1", "adapter": "203.0.113.9"}})
            hub.send_dmx([(0, b"\x01\x02\x03")])
            self.assertIn("203.0.113.9", hub.dmx["error"])
            rx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            rx.bind(("127.0.0.1", 0))
            rx.settimeout(2)
            hub.configure({"dmx": {"protocol": "sacn", "host": "127.0.0.1", "adapter": "127.0.0.1"}})
            old = bridge.SACN_PORT
            bridge.SACN_PORT = rx.getsockname()[1]
            try:
                hub.send_dmx([(1, b"\xff\x00\x80")])
                data, addr = rx.recvfrom(1024)
            finally:
                bridge.SACN_PORT = old
                rx.close()
            self.assertEqual(hub.dmx["error"], "")
            self.assertEqual(addr[0], "127.0.0.1")
            self.assertEqual(data[-3:], b"\xff\x00\x80")
        finally:
            hub.close()


class LinkTests(unittest.TestCase):
    def test_parse_carabiner(self):
        s = tempo_sync.parse_carabiner("status { :peers 2 :bpm 121.500000 :start 73743731220 :beat 597.737570 }")
        self.assertEqual(s["peers"], 2)
        self.assertAlmostEqual(s["bpm"], 121.5)
        self.assertAlmostEqual(s["beat"], 597.73757)
        self.assertIsNone(tempo_sync.parse_carabiner("bad-command"))

    def test_carabiner_client(self):
        port = free_port(socket.SOCK_STREAM)
        server = socket.socket()
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        server.bind(("127.0.0.1", port))
        server.listen(1)
        received = []

        def serve():
            conn, _ = server.accept()
            conn.settimeout(3)
            buf = b""
            try:
                while True:
                    data = conn.recv(1024)
                    if not data:
                        return
                    buf += data
                    while b"\n" in buf:
                        line, buf = buf.split(b"\n", 1)
                        received.append(line.decode())
                        if line == b"status":
                            conn.sendall(b"status { :peers 1 :bpm 128.000000 :start 1 :beat 32.250000 }\n")
            except OSError:
                pass
            finally:
                conn.close()

        threading.Thread(target=serve, daemon=True).start()
        got = []
        client = tempo_sync.CarabinerClient(got.append, port=port, poll=0.05)
        client.start()
        try:
            deadline = time.time() + 3
            while not got and time.time() < deadline:
                time.sleep(0.02)
            self.assertTrue(got, client.error)
            self.assertEqual(got[0]["bpm"], 128.0)
            self.assertEqual(got[0]["beat"], 32.25)
            self.assertEqual(got[0]["peers"], 1)
            self.assertTrue(client.set_tempo(140))
            deadline = time.time() + 2
            while not any(r.startswith("bpm") for r in received) and time.time() < deadline:
                time.sleep(0.02)
            self.assertIn("bpm 140.000", received)
        finally:
            client.stop()
            server.close()

    def test_carabiner_missing(self):
        client = tempo_sync.CarabinerClient(lambda r: None, port=free_port(socket.SOCK_STREAM))
        client.start()
        try:
            deadline = time.monotonic() + 3  # The connection attempt can take two seconds.
            while not client.error and time.monotonic() < deadline:
                time.sleep(0.02)
            self.assertIn("Carabiner is not running", client.error)
        finally:
            client.stop()

    def test_linkpython(self):
        class Clock:
            def micros(self):
                return 5_000_000

        class State:
            tempo_value = 122.0

            def tempo(self):
                return State.tempo_value

            def beatAtTime(self, micros, quantum):
                return micros / 1e6 * State.tempo_value / 60

            def isPlaying(self):
                return True

            def setTempo(self, bpm, micros):
                State.tempo_value = bpm

        class Link:
            def __init__(self, bpm):
                self.enabled = False

            def captureSessionState(self):
                return State()

            def commitSessionState(self, s):
                pass

            def clock(self):
                return Clock()

            def numPeers(self):
                return 3

        module = type("link", (), {"Link": Link})
        got = []
        sync = tempo_sync.TempoSync(got.append, link_module=module)
        sync.configure("link")
        try:
            deadline = time.time() + 2
            while not got and time.time() < deadline:
                time.sleep(0.01)
            self.assertEqual(got[0]["bpm"], 122.0)
            self.assertAlmostEqual(got[0]["beat"], 5 * 122 / 60)
            self.assertEqual(got[0]["peers"], 3)
            self.assertEqual(sync.info()["via"], "LinkPython")
            self.assertTrue(sync.set_tempo(130))
            self.assertEqual(State.tempo_value, 130)
        finally:
            sync.stop()

    def test_off(self):
        sync = tempo_sync.TempoSync(lambda r: None, link_module=False)
        sync.configure("bogus")
        self.assertEqual(sync.info()["mode"], "off")
        self.assertFalse(sync.set_tempo(120))


class OscTempoTests(unittest.TestCase):
    def test_osc_tempo(self):
        self.assertEqual(osc_to_command("/prism/bpm", [128.0]), {"type": "tempo", "bpm": 128.0})
        self.assertIsNone(osc_to_command("/prism/bpm", [5.0]))
        self.assertEqual(osc_to_command("/prism/beat", []), {"type": "beat", "beat": None})
        self.assertEqual(osc_to_command("/prism/beat", [3]), {"type": "beat", "beat": 2})
        self.assertEqual(osc_to_command("/prism/beat", [1.0]), {"type": "beat", "beat": None})
        self.assertIsNone(osc_to_command("/prism/beat", [0.0]))
        self.assertIsNone(clean_command({"type": "tempo", "bpm": "fast"}))


class FakeNdi:
    def __init__(self):
        self.frames = []
        self.created = []
        self.destroyed = 0

    def NDIlib_initialize(self):
        return True

    def NDIlib_send_create(self, ref):
        self.created.append(ref._obj.p_ndi_name)
        return 1234

    def NDIlib_send_destroy(self, sender):
        self.destroyed += 1

    def NDIlib_send_send_video_v2(self, sender, ref):
        f = ref._obj
        first = f.p_data[0], f.p_data[1], f.p_data[2], f.p_data[3]
        self.frames.append((f.xres, f.yres, f.FourCC, f.line_stride_in_bytes, f.frame_rate_N, f.frame_rate_D, first))

    def NDIlib_send_get_no_connections(self, sender, timeout):
        return 2


class FakeOutput:
    label = "Fake"

    def __init__(self):
        self.error = ""
        self.receivers = 0
        self.opened = []
        self.sent = []
        self.closed = 0
        self.sender = None

    def available(self):
        return True

    def open(self, name):
        self.opened.append(name)
        self.sender = object()
        return True

    def send(self, frame, w, h, fps):
        self.sent.append((w, h, bytes(frame[:4])))

    def close(self):
        if self.sender:
            self.closed += 1
        self.sender = None


class VideoTests(unittest.TestCase):
    def test_ndi_frame_layout(self):
        self.assertEqual(ctypes.sizeof(video_out.NdiVideoFrame), 72 if ctypes.sizeof(ctypes.c_void_p) == 8 else 60)
        fake = FakeNdi()
        ndi = video_out.NdiOutput(loader=lambda: (fake, ""))
        self.assertTrue(ndi.open("Prism Stage"))
        frame = bytearray(b"\x10\x20\x30\xff" * (4 * 2))
        ndi.send(frame, 4, 2, 30)
        self.assertEqual(fake.created, [b"Prism Stage"])
        self.assertEqual(fake.frames[0], (4, 2, video_out.NDI_FOURCC_RGBA, 16, 30000, 1000, (0x10, 0x20, 0x30, 0xFF)))
        self.assertEqual(ndi.receivers, 2)
        ndi.close()
        self.assertEqual(fake.destroyed, 1)

    def test_ndi_missing(self):
        ndi = video_out.NdiOutput(loader=lambda: (None, "NDI runtime not found."))
        self.assertFalse(ndi.open("x"))
        self.assertIn("NDI runtime not found", ndi.error)

    def test_fourcc(self):
        self.assertEqual(video_out.NDI_FOURCC_RGBA, 0x41424752)

    def test_video_out_delivers_latest(self):
        a, b = FakeOutput(), FakeOutput()
        vo = video_out.VideoOut({"ndi": a, "spout": b})
        vo.configure({"ndi": True, "name": "Stage\nLeft"})
        try:
            vo.submit(bytearray(b"\x01\x02\x03\x04" * 4), 2, 2, 30)
            deadline = time.time() + 2
            while not a.sent and time.time() < deadline:
                time.sleep(0.01)
            self.assertEqual(a.sent[0], (2, 2, b"\x01\x02\x03\x04"))
            self.assertEqual(a.opened, ["StageLeft"])
            self.assertEqual(b.sent, [])
            info = vo.info()
            self.assertTrue(info["ndi"]["enabled"])
            self.assertFalse(info["spout"]["enabled"])
            vo.configure({"ndi": False, "spout": True})
            vo.submit(bytearray(16), 2, 2, 30)
            deadline = time.time() + 2
            while not b.sent and time.time() < deadline:
                time.sleep(0.01)
            self.assertEqual(len(b.sent), 1)
            self.assertEqual(a.closed, 1)
        finally:
            vo.close()

    def test_platform_messages(self):
        if not sys.platform.startswith("win"):
            spout = video_out.SpoutOutput()
            self.assertFalse(spout.available())
            self.assertIn("Windows", spout.error)
        if sys.platform != "darwin":
            syphon = video_out.SyphonOutput()
            self.assertFalse(syphon.available())
            self.assertIn("macOS", syphon.error)


if __name__ == "__main__":
    unittest.main()
