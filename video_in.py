"""Bring NDI video from the network into the studio, for the control bridge.

The launcher finds NDI sources and receives one of them through the NDI runtime
library that NDI Tools installs (loaded with ctypes, like video_out.py). The
studio page pulls the newest frame as raw RGBA from /api/video-in/frame and
turns it into a live video stream that camera layers can use.

The receiver starts when the studio asks for a source's frames and stops by
itself a few seconds after the studio stops asking.
"""
import ctypes
import threading
import time

from video_out import NdiVideoFrame, ndi_library_candidates

NDI_FRAME_NONE = 0
NDI_FRAME_VIDEO = 1
NDI_COLOR_RGBX_RGBA = 2
NDI_BANDWIDTH_LOWEST = 0
NDI_BANDWIDTH_HIGHEST = 100
IDLE_SECONDS = 5.0
MAX_SOURCES = 64


class NdiFindCreate(ctypes.Structure):
    _fields_ = [
        ("show_local_sources", ctypes.c_bool),
        ("p_groups", ctypes.c_char_p),
        ("p_extra_ips", ctypes.c_char_p),
    ]


class NdiSource(ctypes.Structure):
    _fields_ = [
        ("p_ndi_name", ctypes.c_char_p),
        ("p_url_address", ctypes.c_char_p),
    ]


class NdiRecvCreate(ctypes.Structure):
    _fields_ = [
        ("source_to_connect_to", NdiSource),
        ("color_format", ctypes.c_int),
        ("bandwidth", ctypes.c_int),
        ("allow_video_fields", ctypes.c_bool),
        ("p_ndi_recv_name", ctypes.c_char_p),
    ]


def load_ndi_receive():
    """Return the NDI library with receive argument types set, or (None, reason)."""
    for name in ndi_library_candidates():
        try:
            lib = ctypes.CDLL(name)
        except OSError:
            continue
        try:
            lib.NDIlib_initialize.restype = ctypes.c_bool
            lib.NDIlib_find_create_v2.argtypes = [ctypes.POINTER(NdiFindCreate)]
            lib.NDIlib_find_create_v2.restype = ctypes.c_void_p
            lib.NDIlib_find_destroy.argtypes = [ctypes.c_void_p]
            lib.NDIlib_find_get_current_sources.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint32)]
            lib.NDIlib_find_get_current_sources.restype = ctypes.POINTER(NdiSource)
            lib.NDIlib_recv_create_v3.argtypes = [ctypes.POINTER(NdiRecvCreate)]
            lib.NDIlib_recv_create_v3.restype = ctypes.c_void_p
            lib.NDIlib_recv_destroy.argtypes = [ctypes.c_void_p]
            lib.NDIlib_recv_capture_v2.argtypes = [ctypes.c_void_p, ctypes.POINTER(NdiVideoFrame),
                                                   ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32]
            lib.NDIlib_recv_capture_v2.restype = ctypes.c_int
            lib.NDIlib_recv_free_video_v2.argtypes = [ctypes.c_void_p, ctypes.POINTER(NdiVideoFrame)]
        except AttributeError:
            continue
        return lib, ""
    return None, "NDI runtime not found. Install NDI Tools (ndi.video/tools) and restart Prism Stage."


def copy_rows(data, width, height, stride):
    """Copy an RGBA picture whose rows may be padded into a tight bytearray."""
    row = width * 4
    if stride == row:
        return bytearray(ctypes.string_at(data, row * height))
    out = bytearray(row * height)
    base = ctypes.cast(data, ctypes.c_void_p).value
    for y in range(height):
        out[y * row:(y + 1) * row] = ctypes.string_at(base + y * stride, row)
    return out


class NdiInput:
    """Lists NDI sources and keeps the newest frame of the one being watched."""

    def __init__(self, loader=load_ndi_receive, idle=IDLE_SECONDS):
        self.loader = loader
        self.idle = idle
        self.lib = None
        self.error = ""
        self.finder = None
        self.lock = threading.Condition()
        self.source = ""
        self.preview = False
        self.frame = None
        self.size = (0, 0)
        self.seq = 0
        self.wanted = 0.0
        self.thread = None
        self.closed = False

    def available(self):
        if self.lib is None and not self.error:
            self.lib, self.error = self.loader()
            if self.lib is not None and not self.lib.NDIlib_initialize():
                self.lib, self.error = None, "This processor cannot run NDI."
        return self.lib is not None

    def sources(self):
        if not self.available():
            return []
        with self.lock:
            if self.finder is None:
                self.finder = self.lib.NDIlib_find_create_v2(ctypes.byref(NdiFindCreate(True, None, None)))
            if not self.finder:
                self.finder = None
                return []
            count = ctypes.c_uint32(0)
            found = self.lib.NDIlib_find_get_current_sources(self.finder, ctypes.byref(count))
            names = []
            for i in range(min(count.value, MAX_SOURCES)):
                name = found[i].p_ndi_name
                if name:
                    names.append(name.decode("utf-8", "replace"))
        return sorted(set(names))

    def info(self):
        return {"available": self.available(), "error": self.error, "sources": self.sources(),
                "watching": self.source if self.thread else ""}

    def latest(self, source, after=0, preview=False, wait=0.0):
        """Return (seq, width, height, rgba) for source, or None when nothing newer has arrived."""
        if not source or not self.available():
            return None
        with self.lock:
            self.wanted = time.monotonic()
            if source != self.source or preview != self.preview or not self.thread:
                self.source, self.preview = source, preview
                self.frame, self.size = None, (0, 0)
                self.lock.notify_all()
                if not self.thread:
                    self.thread = threading.Thread(target=self._loop, daemon=True)
                    self.thread.start()
            if wait > 0 and (self.frame is None or self.seq <= after):
                self.lock.wait_for(lambda: self.frame is not None and self.seq > after, wait)
            if self.frame is None or self.seq <= after:
                return None
            return self.seq, self.size[0], self.size[1], self.frame

    def _loop(self):
        lib, recv, watching = self.lib, None, None
        try:
            while not self.closed:
                with self.lock:
                    if time.monotonic() - self.wanted > self.idle:
                        break
                    want = (self.source, self.preview)
                if want != watching:
                    if recv:
                        lib.NDIlib_recv_destroy(recv)
                    create = NdiRecvCreate(NdiSource(want[0].encode("utf-8"), None), NDI_COLOR_RGBX_RGBA,
                                           NDI_BANDWIDTH_LOWEST if want[1] else NDI_BANDWIDTH_HIGHEST,
                                           False, b"Prism Stage")
                    recv = lib.NDIlib_recv_create_v3(ctypes.byref(create))
                    watching = want
                    if not recv:
                        self.error = "NDI could not receive " + want[0] + "."
                        time.sleep(1)
                        watching = None
                        continue
                    self.error = ""
                video = NdiVideoFrame()
                kind = lib.NDIlib_recv_capture_v2(recv, ctypes.byref(video), None, None, 200)
                if kind != NDI_FRAME_VIDEO:
                    continue
                try:
                    width, height = video.xres, video.yres
                    if width > 0 and height > 0 and video.p_data:
                        stride = video.line_stride_in_bytes or width * 4
                        frame = copy_rows(video.p_data, width, height, stride)
                        with self.lock:
                            if (self.source, self.preview) == watching:
                                self.frame, self.size = frame, (width, height)
                                self.seq += 1
                                self.lock.notify_all()
                finally:
                    lib.NDIlib_recv_free_video_v2(recv, ctypes.byref(video))
        finally:
            if recv:
                lib.NDIlib_recv_destroy(recv)
            with self.lock:
                self.thread = None
                self.frame = None

    def close(self):
        self.closed = True
        with self.lock:
            self.lock.notify_all()
            if self.finder and self.lib:
                self.lib.NDIlib_find_destroy(self.finder)
            self.finder = None
