"""NDI input through the launcher (video_in.py), with the NDI runtime faked.

Run with  python3 -m unittest tests/test_video_in.py
"""
import ctypes
import pathlib
import sys
import time
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import video_in  # noqa: E402
from video_out import NdiVideoFrame  # noqa: E402


class FakeNdiReceive:
    """Two sources; each capture returns a 3x2 frame whose rows are padded to 16 bytes."""

    def __init__(self, names=(b"STUDIO (Cam 1)", b"LAPTOP (Resolume)")):
        self.names = names
        self.created = []
        self.destroyed = 0
        self.freed = 0
        self.buffers = []
        self.shade = 0

    def NDIlib_initialize(self):
        return True

    def NDIlib_find_create_v2(self, create):
        return 1

    def NDIlib_find_destroy(self, finder):
        pass

    def NDIlib_find_get_current_sources(self, finder, count):
        self.sources = (video_in.NdiSource * len(self.names))(*[video_in.NdiSource(n, None) for n in self.names])
        count._obj.value = len(self.names)
        return self.sources

    def NDIlib_recv_create_v3(self, create):
        c = create._obj
        self.created.append((c.source_to_connect_to.p_ndi_name, c.color_format, c.bandwidth))
        return 7

    def NDIlib_recv_destroy(self, recv):
        self.destroyed += 1

    def NDIlib_recv_capture_v2(self, recv, video, audio, meta, timeout):
        time.sleep(0.01)
        self.shade = (self.shade + 1) % 250
        width, height, stride = 3, 2, 16
        data = bytearray(stride * height)
        for y in range(height):
            for x in range(width):
                data[y * stride + x * 4:y * stride + x * 4 + 4] = bytes((self.shade, x, y, 255))
        buf = (ctypes.c_uint8 * len(data)).from_buffer(data)
        self.buffers.append((data, buf))
        v = video._obj
        v.xres, v.yres, v.line_stride_in_bytes = width, height, stride
        v.p_data = ctypes.cast(buf, ctypes.POINTER(ctypes.c_uint8))
        return video_in.NDI_FRAME_VIDEO

    def NDIlib_recv_free_video_v2(self, recv, video):
        self.freed += 1


class VideoInTests(unittest.TestCase):
    def test_struct_layouts(self):
        ptr = ctypes.sizeof(ctypes.c_void_p)
        self.assertEqual(ctypes.sizeof(video_in.NdiSource), 2 * ptr)
        if ptr == 8:
            self.assertEqual(ctypes.sizeof(video_in.NdiRecvCreate), 40)

    def test_copy_rows_drops_padding(self):
        data = bytearray(b"ABCDEFGH" + b"xxxx" + b"IJKLMNOP" + b"yyyy")
        buf = (ctypes.c_uint8 * len(data)).from_buffer(data)
        out = video_in.copy_rows(ctypes.cast(buf, ctypes.POINTER(ctypes.c_uint8)), 2, 2, 12)
        self.assertEqual(bytes(out), b"ABCDEFGHIJKLMNOP")

    def test_lists_sources_sorted(self):
        ndi = video_in.NdiInput(loader=lambda: (FakeNdiReceive(), ""))
        self.assertEqual(ndi.sources(), ["LAPTOP (Resolume)", "STUDIO (Cam 1)"])
        info = ndi.info()
        self.assertTrue(info["available"])
        self.assertEqual(info["watching"], "")
        ndi.close()

    def test_missing_runtime(self):
        ndi = video_in.NdiInput(loader=lambda: (None, "NDI runtime not found."))
        self.assertEqual(ndi.sources(), [])
        self.assertIsNone(ndi.latest("STUDIO (Cam 1)"))
        self.assertEqual(ndi.info(), {"available": False, "error": "NDI runtime not found.", "sources": [], "watching": ""})

    def test_receives_newest_frame_and_stops_when_idle(self):
        fake = FakeNdiReceive()
        ndi = video_in.NdiInput(loader=lambda: (fake, ""), idle=0.3)
        got = ndi.latest("STUDIO (Cam 1)", wait=2)
        self.assertIsNotNone(got)
        seq, width, height, frame = got
        self.assertEqual((width, height, len(frame)), (3, 2, 24))
        self.assertEqual(bytes(frame[4:8])[1:], bytes((1, 0, 255)))
        self.assertEqual(bytes(frame[12:16])[1:], bytes((0, 1, 255)))
        self.assertEqual(fake.created[0], (b"STUDIO (Cam 1)", video_in.NDI_COLOR_RGBX_RGBA, video_in.NDI_BANDWIDTH_HIGHEST))
        newer = ndi.latest("STUDIO (Cam 1)", after=seq, wait=2)
        self.assertGreater(newer[0], seq)
        self.assertIsNone(ndi.latest("STUDIO (Cam 1)", after=10 ** 9))
        # Switching to a preview of another source reconnects the receiver.
        ndi.latest("LAPTOP (Resolume)", preview=True, wait=2)
        self.assertEqual(fake.created[-1][::2], (b"LAPTOP (Resolume)", video_in.NDI_BANDWIDTH_LOWEST))
        self.assertEqual(ndi.info()["watching"], "LAPTOP (Resolume)")
        deadline = time.monotonic() + 3
        while ndi.thread and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertIsNone(ndi.thread)
        self.assertEqual(fake.destroyed, 2)
        self.assertEqual(fake.freed, len(fake.buffers))
        ndi.close()


if __name__ == "__main__":
    unittest.main()
