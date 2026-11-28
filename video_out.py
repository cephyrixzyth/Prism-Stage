"""Share the program picture with other video software, for the control bridge.

The studio page sends raw RGBA frames to the launcher, which passes the latest
one to each output that is switched on:

  * NDI, over the network, through the NDI runtime library that NDI Tools
    installs (loaded with ctypes, so no Python packages are needed).
  * Spout, on Windows, through the SpoutGL module (``pip install SpoutGL``).
  * Syphon, on macOS, through the syphon-python module
    (``pip install syphon-python``).

Every output is optional. When its library is missing the output reports why
and the others keep working.
"""
import ctypes
import ctypes.util
import os
import pathlib
import sys
import threading
import time

MAX_WIDTH = 3840
MAX_HEIGHT = 2160
GL_RGBA = 0x1908


def fourcc(code):
    return code[0] | code[1] << 8 | code[2] << 16 | code[3] << 24


NDI_FOURCC_RGBA = fourcc(b"RGBA")
NDI_PROGRESSIVE = 1
NDI_TIMECODE_SYNTHESIZE = (1 << 63) - 1


class NdiSendCreate(ctypes.Structure):
    _fields_ = [
        ("p_ndi_name", ctypes.c_char_p),
        ("p_groups", ctypes.c_char_p),
        ("clock_video", ctypes.c_bool),
        ("clock_audio", ctypes.c_bool),
    ]


class NdiVideoFrame(ctypes.Structure):
    _fields_ = [
        ("xres", ctypes.c_int),
        ("yres", ctypes.c_int),
        ("FourCC", ctypes.c_int),
        ("frame_rate_N", ctypes.c_int),
        ("frame_rate_D", ctypes.c_int),
        ("picture_aspect_ratio", ctypes.c_float),
        ("frame_format_type", ctypes.c_int),
        ("timecode", ctypes.c_int64),
        ("p_data", ctypes.POINTER(ctypes.c_uint8)),
        ("line_stride_in_bytes", ctypes.c_int),
        ("p_metadata", ctypes.c_char_p),
        ("timestamp", ctypes.c_int64),
    ]


def ndi_library_candidates():
    override = os.environ.get("PRISM_NDI_LIBRARY")
    if override:
        yield override
    if sys.platform.startswith("win"):
        for var in ("NDI_RUNTIME_DIR_V6", "NDI_RUNTIME_DIR_V5", "NDI_RUNTIME_DIR_V4"):
            folder = os.environ.get(var)
            if folder:
                yield str(pathlib.Path(folder) / "Processing.NDI.Lib.x64.dll")
        yield "Processing.NDI.Lib.x64.dll"
    elif sys.platform == "darwin":
        for var in ("NDI_RUNTIME_DIR_V6", "NDI_RUNTIME_DIR_V5"):
            folder = os.environ.get(var)
            if folder:
                yield str(pathlib.Path(folder) / "libndi.dylib")
        yield "/usr/local/lib/libndi.dylib"
        yield "/Library/NDI SDK for Apple/lib/macOS/libndi.dylib"
        yield "/Library/NDI/lib/libndi.dylib"
        yield "libndi.dylib"
    else:
        for var in ("NDI_RUNTIME_DIR_V6", "NDI_RUNTIME_DIR_V5"):
            folder = os.environ.get(var)
            if folder:
                yield str(pathlib.Path(folder) / "libndi.so")
        yield "libndi.so.6"
        yield "libndi.so.5"
        yield "libndi.so"
        found = ctypes.util.find_library("ndi")
        if found:
            yield found


def load_ndi():
    """Return the NDI library with argument types set, or (None, reason)."""
    for name in ndi_library_candidates():
        try:
            lib = ctypes.CDLL(name)
        except OSError:
            continue
        try:
            lib.NDIlib_initialize.restype = ctypes.c_bool
            lib.NDIlib_send_create.argtypes = [ctypes.POINTER(NdiSendCreate)]
            lib.NDIlib_send_create.restype = ctypes.c_void_p
            lib.NDIlib_send_destroy.argtypes = [ctypes.c_void_p]
            lib.NDIlib_send_send_video_v2.argtypes = [ctypes.c_void_p, ctypes.POINTER(NdiVideoFrame)]
            lib.NDIlib_send_get_no_connections.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
            lib.NDIlib_send_get_no_connections.restype = ctypes.c_int
        except AttributeError:
            continue
        return lib, ""
    return None, "NDI runtime not found. Install NDI Tools (ndi.video/tools) and restart Prism Stage."


class NdiOutput:
    label = "NDI"

    def __init__(self, loader=load_ndi):
        self.loader = loader
        self.lib = None
        self.sender = None
        self.name = ""
        self.error = ""
        self.receivers = 0
        self.checked = 0.0

    def available(self):
        if self.lib is None:
            self.lib, self.error = self.loader()
        return self.lib is not None

    def open(self, name):
        if not self.available():
            return False
        if self.sender and self.name == name:
            return True
        self.close()
        if not self.lib.NDIlib_initialize():
            self.error = "This processor cannot run NDI."
            return False
        create = NdiSendCreate(name.encode("utf-8"), None, False, False)
        sender = self.lib.NDIlib_send_create(ctypes.byref(create))
        if not sender:
            self.error = "NDI could not create the source " + name + "."
            return False
        self.sender, self.name, self.error = sender, name, ""
        return True

    def send(self, frame, width, height, fps):
        if not self.sender:
            return
        buf = (ctypes.c_uint8 * len(frame)).from_buffer(frame)
        video = NdiVideoFrame(
            width, height, NDI_FOURCC_RGBA, max(1, int(round(fps * 1000))), 1000,
            width / height, NDI_PROGRESSIVE, NDI_TIMECODE_SYNTHESIZE,
            ctypes.cast(buf, ctypes.POINTER(ctypes.c_uint8)), width * 4, None, 0)
        self.lib.NDIlib_send_send_video_v2(self.sender, ctypes.byref(video))
        now = time.monotonic()
        if now - self.checked > 1:
            self.checked = now
            self.receivers = max(0, self.lib.NDIlib_send_get_no_connections(self.sender, 0))

    def close(self):
        if self.sender:
            self.lib.NDIlib_send_destroy(self.sender)
        self.sender = None
        self.receivers = 0


class SpoutOutput:
    label = "Spout"

    def __init__(self, module=None):
        self.module = module
        self.sender = None
        self.window = None
        self.name = ""
        self.error = ""
        self.receivers = 0

    def available(self):
        if not sys.platform.startswith("win") and self.module is None:
            self.error = "Spout works on Windows only."
            return False
        if self.module is None:
            try:
                import SpoutGL  # type: ignore
                self.module = SpoutGL
            except Exception:
                self.error = "Spout needs the SpoutGL module: run  py -3 -m pip install SpoutGL glfw  and restart Prism Stage."
                return False
        return True

    def open(self, name):
        if not self.available():
            return False
        if self.sender and self.name == name:
            return True
        self.close()
        try:
            sender = self.module.SpoutSender()
            # Spout shares an OpenGL texture, so it needs a (hidden) OpenGL context on this thread.
            make = getattr(sender, "createOpenGL", None) or getattr(sender, "CreateOpenGL", None)
            if make:
                make()
            else:
                try:
                    import glfw  # type: ignore  # noqa: F401
                except ImportError:
                    self.error = ("Spout needs an OpenGL window from the glfw module: run  "
                                  "py -3 -m pip install glfw  and restart Prism Stage.")
                    return False
                self.window = hidden_gl_window()
            sender.setSenderName(name)
        except Exception as exc:
            self.error = "Spout could not start: %s" % exc
            return False
        self.sender, self.name, self.error = sender, name, ""
        return True

    def send(self, frame, width, height, fps):
        if not self.sender:
            return
        if not self.sender.sendImage(frame, width, height, GL_RGBA, False, 0):
            self.error = "Spout did not accept the frame."
        else:
            self.error = ""

    def close(self):
        if self.sender:
            try:
                self.sender.releaseSender()
            except Exception:
                pass
        self.sender = None
        if self.window is not None:
            try:
                import glfw  # type: ignore
                glfw.destroy_window(self.window)
            except Exception:
                pass
            self.window = None


def hidden_gl_window():
    import glfw  # type: ignore
    if not glfw.init():
        raise RuntimeError("OpenGL is not available")
    glfw.window_hint(glfw.VISIBLE, False)
    window = glfw.create_window(16, 16, "Prism Stage Spout", None, None)
    glfw.make_context_current(window)
    return window


class SyphonOutput:
    label = "Syphon"

    def __init__(self, module=None):
        self.module = module
        self.server = None
        self.texture = None
        self.size = (0, 0)
        self.name = ""
        self.error = ""
        self.receivers = 0
        self.np = None

    def available(self):
        if sys.platform != "darwin" and self.module is None:
            self.error = "Syphon works on macOS only."
            return False
        if self.module is None:
            try:
                import numpy  # type: ignore
                import syphon  # type: ignore
                import syphon.utils.numpy  # type: ignore
                import syphon.utils.raw  # type: ignore
                self.module, self.np = syphon, numpy
            except Exception:
                self.error = "Syphon needs the syphon-python module: run  python3 -m pip install syphon-python  and restart Prism Stage."
                return False
        return True

    def open(self, name):
        if not self.available():
            return False
        if self.server and self.name == name:
            return True
        self.close()
        try:
            self.server = self.module.SyphonMetalServer(name)
        except Exception as exc:
            self.error = "Syphon could not start: %s" % exc
            return False
        self.name, self.error = name, ""
        return True

    def send(self, frame, width, height, fps):
        if not self.server:
            return
        utils = self.module.utils
        if self.size != (width, height) or self.texture is None:
            self.texture = utils.raw.create_mtl_texture(self.server.device, width, height)
            self.size = (width, height)
        image = self.np.frombuffer(frame, dtype=self.np.uint8).reshape(height, width, 4)
        utils.numpy.copy_image_to_mtl_texture(image, self.texture)
        self.server.publish_frame_texture(self.texture)
        try:
            self.receivers = 1 if self.server.has_clients else 0
        except Exception:
            pass

    def close(self):
        if self.server:
            try:
                self.server.stop()
            except Exception:
                pass
        self.server = None
        self.texture = None
        self.size = (0, 0)


class VideoOut:
    """Keeps the newest frame and hands it to every enabled output on one thread."""

    def __init__(self, outputs=None):
        self.outputs = outputs or {"ndi": NdiOutput(), "spout": SpoutOutput(), "syphon": SyphonOutput()}
        self.enabled = {k: False for k in self.outputs}
        self.name = "Prism Stage"
        self.cond = threading.Condition()
        self.frame = None
        self.size = (0, 0)
        self.fps = 30.0
        self.version = 0
        self.sent = 0
        self.dropped = 0
        self.last_frame = 0.0
        self.thread = None
        self.closed = False

    def configure(self, cfg):
        if not isinstance(cfg, dict):
            return
        name = cfg.get("name")
        if isinstance(name, str) and name.strip():
            self.name = "".join(c for c in name.strip() if c.isprintable())[:63] or "Prism Stage"
        with self.cond:
            for key in self.outputs:
                if key in cfg:
                    self.enabled[key] = bool(cfg.get(key))
            self.version += 1
            self.cond.notify_all()
        if any(self.enabled.values()) and not self.thread:
            self.thread = threading.Thread(target=self._loop, daemon=True)
            self.thread.start()

    def active(self):
        return any(self.enabled.values())

    def submit(self, frame, width, height, fps=30.0):
        with self.cond:
            if self.frame is not None:
                self.dropped += 1
            self.frame = frame
            self.size = (width, height)
            self.fps = fps
            self.last_frame = time.monotonic()
            self.cond.notify_all()

    def _loop(self):
        opened = {}
        while not self.closed:
            with self.cond:
                while self.frame is None and not self.closed:
                    self.cond.wait(0.5)
                    if self.version != opened.get("_version"):
                        break
                frame, self.frame = self.frame, None
                width, height = self.size
                fps = self.fps
                enabled = dict(self.enabled)
                version = self.version
            if opened.get("_version") != version or opened.get("_name") != self.name:
                for key, output in self.outputs.items():
                    if enabled[key]:
                        output.open(self.name)
                    else:
                        output.close()
                opened = {"_version": version, "_name": self.name}
            if frame is None:
                continue
            for key, output in self.outputs.items():
                if not enabled[key]:
                    continue
                try:
                    output.send(frame, width, height, fps)
                except Exception as exc:
                    output.error = "%s: %s" % (output.label, exc)
            self.sent += 1
        for output in self.outputs.values():
            try:
                output.close()
            except Exception:
                pass

    def info(self):
        out = {"name": self.name, "frames": self.sent, "dropped": self.dropped,
               "width": self.size[0], "height": self.size[1],
               "receiving": time.monotonic() - self.last_frame < 1.5}
        for key, output in self.outputs.items():
            on = self.enabled[key]
            if on and output.error == "" and not getattr(output, "sender", None) and not getattr(output, "server", None):
                # Not opened yet: check the library so the panel can say what is missing.
                output.available()
            out[key] = {"enabled": on, "error": output.error if on else "", "receivers": output.receivers if on else 0}
        return out

    def close(self):
        self.closed = True
        with self.cond:
            self.cond.notify_all()
