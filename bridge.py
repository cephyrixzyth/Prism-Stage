"""Control bridge for Prism Stage. Standard library only.

The studio page stays in charge of the show. This module relays:
  * commands from OSC, the REST API and the phone remote to the studio,
  * the studio's state to OSC listeners and the phone remote,
  * DMX frames from the studio to Art-Net or sACN lights,
  * PJ-Link commands from the studio to projectors,
  * tempo from Ableton Link or Pioneer Pro DJ Link to the studio (tempo_sync.py),
  * the program picture from the studio to NDI, Spout or Syphon (video_out.py),
  * NDI video from the network to the studio's live video layers (video_in.py).

Only the studio page on this computer (loopback, same origin) may change the
configuration, send lights or talk to projectors. The phone remote is off until
the operator turns it on, listens on its own port and needs the PIN.
"""
import collections
import hashlib
import hmac
import http.server
import ipaddress
import json
import pathlib
import secrets
import select
import socket
import struct
import threading
import time
import urllib.parse
import uuid

from tempo_sync import TempoSync
from video_out import VideoOut, MAX_WIDTH, MAX_HEIGHT
from video_in import NdiInput

ROOT = pathlib.Path(__file__).resolve().parent
MAX_BODY = 1 << 20
REMOTE_FILES = {
    "control.html": "text/html; charset=utf-8",
    "control.js": "text/javascript",
    "control.css": "text/css",
    "mark.svg": "image/svg+xml",
}
TARGET_CHARS = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")


# ── Commands ────────────────────────────────────────────────────────────────

def clean_command(cmd):
    """Return a validated command dict, or None. The studio validates again."""
    if not isinstance(cmd, dict):
        return None
    kind = cmd.get("type")
    def ident(x, n=48):
        return isinstance(x, str) and 0 < len(x) <= n and set(x) <= TARGET_CHARS
    def number(x):
        return isinstance(x, (int, float)) and not isinstance(x, bool) and x == x and abs(x) < 1e9
    if kind == "action" and ident(cmd.get("id")):
        return {"type": "action", "id": cmd["id"]}
    if kind == "set" and ident(cmd.get("target")) and number(cmd.get("value")):
        return {"type": "set", "target": cmd["target"], "value": float(cmd["value"]),
                "normalized": bool(cmd.get("normalized", True))}
    if kind == "macro" and isinstance(cmd.get("index"), int) and number(cmd.get("value")):
        return {"type": "macro", "index": cmd["index"], "value": float(cmd["value"])}
    if kind == "cue" and isinstance(cmd.get("index"), int) and 0 <= cmd["index"] < 10000:
        return {"type": "cue", "index": cmd["index"]}
    if kind == "scene" and isinstance(cmd.get("id"), str) and 0 < len(cmd["id"]) <= 200:
        return {"type": "scene", "id": cmd["id"]}
    if kind == "text" and isinstance(cmd.get("text"), str) and len(cmd["text"]) <= 400:
        return {"type": "text", "text": cmd["text"]}
    if kind == "tempo" and number(cmd.get("bpm")) and 20 <= cmd["bpm"] <= 300:
        return {"type": "tempo", "bpm": float(cmd["bpm"])}
    if kind == "beat":
        beat = cmd.get("beat")
        return {"type": "beat", "beat": int(beat) if number(beat) and 0 <= beat < 1e6 else None}
    return None


# ── OSC ─────────────────────────────────────────────────────────────────────

def _osc_string(data, i):
    end = data.index(b"\0", i)
    s = data[i:end].decode("utf-8", "replace")
    return s, (end + 4) & ~3


def osc_parse(data):
    """Yield (address, args) for a packet, including messages inside bundles."""
    if data.startswith(b"#bundle\0"):
        i = 16
        while i + 4 <= len(data):
            (size,) = struct.unpack(">i", data[i:i + 4])
            i += 4
            if size <= 0 or i + size > len(data):
                return
            yield from osc_parse(data[i:i + size])
            i += size
        return
    if not data.startswith(b"/"):
        return
    address, i = _osc_string(data, 0)
    args = []
    if i < len(data) and data[i:i + 1] == b",":
        tags, i = _osc_string(data, i)
        for tag in tags[1:]:
            if tag == "i":
                args.append(struct.unpack(">i", data[i:i + 4])[0]); i += 4
            elif tag == "f":
                args.append(struct.unpack(">f", data[i:i + 4])[0]); i += 4
            elif tag == "d":
                args.append(struct.unpack(">d", data[i:i + 8])[0]); i += 8
            elif tag == "h":
                args.append(struct.unpack(">q", data[i:i + 8])[0]); i += 8
            elif tag == "s":
                s, i = _osc_string(data, i); args.append(s)
            elif tag == "b":
                (n,) = struct.unpack(">i", data[i:i + 4]); i = (i + 4 + n + 3) & ~3
            elif tag == "T":
                args.append(1)
            elif tag == "F":
                args.append(0)
            elif tag in "NI":
                pass
            else:
                break
    yield address, args


def _pad(b):
    return b + b"\0" * (4 - len(b) % 4)


def osc_message(address, *args):
    tags, body = ",", b""
    for a in args:
        if isinstance(a, bool) or isinstance(a, int):
            tags += "i"; body += struct.pack(">i", int(a))
        elif isinstance(a, float):
            tags += "f"; body += struct.pack(">f", a)
        else:
            tags += "s"; body += _pad(str(a).encode("utf-8"))
    return _pad(address.encode("utf-8")) + _pad(tags.encode()) + body


def osc_to_command(address, args):
    """Map an OSC address to a studio command. Buttons fire on values above 0.5."""
    parts = [p for p in address.split("/") if p]
    if not parts or parts[0] != "prism":
        return None
    parts = parts[1:]
    first = args[0] if args else None
    num = first if isinstance(first, (int, float)) else None
    pressed = num is None or num > 0.5
    simple = {"go": "nextCue", "back": "prevCue", "cut": "cutCue", "tap": "tap",
              "blackout": "blackout", "play": "togglePlay", "freeze": "freeze",
              "strobe": "strobe", "autopilot": "autopilot", "fade": "fadeBlack"}
    if len(parts) == 1 and parts[0] in simple:
        return clean_command({"type": "action", "id": simple[parts[0]]}) if pressed else None
    if len(parts) == 2 and parts[0] == "action":
        return clean_command({"type": "action", "id": parts[1]}) if pressed else None
    if len(parts) == 2 and parts[0] == "scene" and parts[1] in ("next", "prev", "random"):
        ids = {"next": "nextScene", "prev": "prevScene", "random": "randomScene"}
        return clean_command({"type": "action", "id": ids[parts[1]]}) if pressed else None
    if parts[:1] == ["cue"]:
        if len(parts) == 2 and parts[1].isdigit():
            return clean_command({"type": "cue", "index": int(parts[1]) - 1}) if pressed else None
        if len(parts) == 1 and num is not None and num >= 1:
            return clean_command({"type": "cue", "index": int(num) - 1})
        return None
    if len(parts) == 2 and parts[0] == "macro" and parts[1].isdigit() and num is not None:
        return clean_command({"type": "macro", "index": int(parts[1]) - 1, "value": float(num)})
    if len(parts) == 2 and parts[0] == "set" and num is not None:
        return clean_command({"type": "set", "target": parts[1], "value": float(num), "normalized": True})
    if len(parts) == 2 and parts[0] == "raw" and num is not None:
        return clean_command({"type": "set", "target": parts[1], "value": float(num), "normalized": False})
    if len(parts) == 1 and parts[0] == "text" and isinstance(first, str):
        return clean_command({"type": "text", "text": first})
    # Tempo from DJ software, beat-link-trigger, Mixxx or a DAW: /prism/bpm 128,
    # /prism/beat (a downbeat) or /prism/beat 3 (beat 3 of the bar, counting from 1).
    if len(parts) == 1 and parts[0] == "bpm" and num is not None:
        return clean_command({"type": "tempo", "bpm": float(num)})
    if len(parts) == 1 and parts[0] == "beat":
        if num is None:
            return clean_command({"type": "beat"})
        if isinstance(first, int) and first >= 1:
            return clean_command({"type": "beat", "beat": first - 1})
        return clean_command({"type": "beat"}) if num > 0.5 else None
    return None


def state_messages(state, previous):
    """OSC feedback for every value that changed since the last state."""
    out = []
    def changed(key):
        return state.get(key) != previous.get(key)
    for key, kind in (("scene", str), ("cue", str), ("bpm", float), ("dimmer", float),
                      ("crossfader", float), ("speed", float)):
        if key in state and changed(key) and isinstance(state[key], (str, int, float)):
            out.append(osc_message("/prism/" + key, kind(state[key])))
    for key in ("playing", "blackout", "autopilot", "strobe", "frozen"):
        if key in state and changed(key):
            out.append(osc_message("/prism/" + key, 1 if state[key] else 0))
    macros = state.get("macros") or []
    old = previous.get("macros") or []
    for i, m in enumerate(macros[:16]):
        value = m.get("value") if isinstance(m, dict) else None
        if isinstance(value, (int, float)) and (i >= len(old) or not isinstance(old[i], dict) or old[i].get("value") != value):
            out.append(osc_message("/prism/macro/%d" % (i + 1), float(value)))
    return out


# ── DMX ─────────────────────────────────────────────────────────────────────

ARTNET_PORT = 6454
SACN_PORT = 5568
SACN_CID = uuid.uuid4().bytes


def artnet_packet(universe, data, sequence=0):
    data = bytes(data[:512])
    if len(data) % 2:
        data += b"\0"
    if len(data) < 2:
        data = data.ljust(2, b"\0")
    return (b"Art-Net\0" + struct.pack("<H", 0x5000) + struct.pack(">H", 14)
            + bytes([sequence & 0xFF, 0]) + struct.pack("<H", universe & 0x7FFF)
            + struct.pack(">H", len(data)) + data)


def sacn_packet(universe, data, sequence=0, source="Prism Stage", priority=100):
    data = bytes(data[:512])
    slots = 1 + len(data)
    dmp_len = 10 + slots
    framing_len = 77 + dmp_len
    root_len = 22 + framing_len
    flags = lambda n: struct.pack(">H", 0x7000 | n)
    root = (struct.pack(">HH", 0x0010, 0x0000) + b"ASC-E1.17\0\0\0"
            + flags(root_len) + struct.pack(">I", 0x00000004) + SACN_CID)
    framing = (flags(framing_len) + struct.pack(">I", 0x00000002)
               + source.encode("utf-8")[:63].ljust(64, b"\0")
               + bytes([priority]) + struct.pack(">H", 0) + bytes([sequence & 0xFF, 0])
               + struct.pack(">H", universe))
    dmp = (flags(dmp_len) + bytes([0x02, 0xA1]) + struct.pack(">HHH", 0x0000, 0x0001, slots)
           + b"\0" + data)
    return root + framing + dmp


def sacn_multicast(universe):
    return "239.255.%d.%d" % ((universe >> 8) & 0xFF, universe & 0xFF)


MAX_DMX_UNIVERSES = 256  # Up to 128 active and 128 retired universes in one update.


def parse_dmx_frame(body):
    """Studio frames: repeated [universe u16 BE][length u16 BE][data]."""
    out, i = [], 0
    while i + 4 <= len(body) and len(out) < MAX_DMX_UNIVERSES:
        universe, length = struct.unpack(">HH", body[i:i + 4])
        i += 4
        if length > 512 or i + length > len(body):
            return None
        out.append((universe, body[i:i + length]))
        i += length
    return out if i == len(body) else None


# ── PJ-Link ─────────────────────────────────────────────────────────────────

PJLINK_COMMANDS = {
    "powerOn": ("POWR", "1"), "powerOff": ("POWR", "0"), "power": ("POWR", "?"),
    "shutterClose": ("AVMT", "31"), "shutterOpen": ("AVMT", "30"), "shutter": ("AVMT", "?"),
    "errors": ("ERST", "?"), "name": ("NAME", "?"), "input": ("INPT", "?"), "lamp": ("LAMP", "?"),
}
PJLINK_ERRORS = {"ERR1": "Unknown command", "ERR2": "Value out of range", "ERR3": "Projector busy or warming up",
                 "ERR4": "Projector failure", "ERRA": "Wrong PJ-Link password"}


def valid_host(host):
    if not isinstance(host, str) or not 0 < len(host) <= 253:
        return False
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return all(c.isalnum() or c in "-." for c in host)


def pjlink(host, command, password="", port=4352, timeout=3.0, value=None):
    """Send one PJ-Link class 1 command. Returns {"ok", "reply", "message"}."""
    if command == "setInput":
        if not (isinstance(value, str) and len(value) == 2 and value.isdigit()):
            return {"ok": False, "message": "Input must be two digits, for example 31 for HDMI 1."}
        body, param = "INPT", value
    elif command in PJLINK_COMMANDS:
        body, param = PJLINK_COMMANDS[command]
    else:
        return {"ok": False, "message": "Unknown projector command."}
    if not valid_host(host) or not isinstance(port, int) or not 1 <= port <= 65535:
        return {"ok": False, "message": "Enter the projector's IP address or host name."}
    try:
        with socket.create_connection((host, port), timeout=timeout) as s:
            s.settimeout(timeout)
            greeting = _read_line(s)
            prefix = ""
            if greeting.startswith("PJLINK 1 "):
                prefix = hashlib.md5((greeting[9:].strip() + (password or "")).encode()).hexdigest()
            elif greeting.startswith("PJLINK ERRA"):
                return {"ok": False, "message": PJLINK_ERRORS["ERRA"]}
            elif not greeting.startswith("PJLINK 0"):
                return {"ok": False, "message": "That device did not answer as a PJ-Link projector."}
            s.sendall((prefix + "%1" + body + " " + param + "\r").encode("ascii"))
            reply = _read_line(s)
    except (OSError, UnicodeError) as exc:
        return {"ok": False, "message": "No answer from %s:%d (%s)." % (host, port, exc.__class__.__name__)}
    if reply.startswith("PJLINK ERRA"):
        return {"ok": False, "message": PJLINK_ERRORS["ERRA"]}
    value_part = reply.split("=", 1)[1] if "=" in reply else reply
    if value_part in PJLINK_ERRORS:
        return {"ok": False, "reply": value_part, "message": PJLINK_ERRORS[value_part]}
    return {"ok": True, "reply": value_part, "message": describe_pjlink(body, param, value_part)}


def _read_line(s):
    buf = b""
    while not buf.endswith(b"\r") and len(buf) < 512:
        chunk = s.recv(1)
        if not chunk:
            break
        buf += chunk
    return buf.decode("ascii", "replace").strip()


def describe_pjlink(body, param, reply):
    if param != "?":
        return "Done."
    if body == "POWR":
        return {"0": "Standby", "1": "On", "2": "Cooling down", "3": "Warming up"}.get(reply, reply)
    if body == "AVMT":
        return {"30": "Shutter open", "31": "Shutter closed", "11": "Picture muted", "21": "Sound muted"}.get(reply, reply)
    if body == "ERST" and len(reply) == 6:
        names = ("fan", "lamp", "temperature", "cover", "filter", "other")
        bad = [n + (" warning" if c == "1" else " error") for n, c in zip(names, reply) if c in "12"]
        return ", ".join(bad) if bad else "No errors"
    if body == "LAMP":
        hours = reply.split()[::2]
        return "Lamp hours: " + ", ".join(hours) if hours else reply
    return reply


# ── Hub ─────────────────────────────────────────────────────────────────────

class Hub:
    """Shared state between the studio, OSC, DMX and remote listeners."""

    def __init__(self, studio_port):
        self.studio_port = studio_port
        self.cond = threading.Condition()
        self.commands = collections.deque(maxlen=256)
        self.seq = 0
        self.state = {}
        self.state_version = 0
        self.preview = b""
        self.preview_version = 0
        self.studio_seen = 0.0
        self.studio_streams = 0
        self.remote_streams = 0
        # Every open studio event stream, oldest first. Only the oldest (the
        # leader) receives commands, so a second studio tab does not take every
        # cue twice or fight the first over the lights.
        self.studio_tokens = []
        self.config_lock = threading.Lock()
        self.config_revision = 0
        self.pin = "%06d" % secrets.randbelow(1000000)
        self.generated_pin = self.pin
        self.failures = {}
        self.osc = {"enabled": False, "port": 9000, "outHost": "", "outPort": 9001, "error": ""}
        self.remote = {"enabled": False, "port": 4864, "error": "", "addresses": []}
        self.dmx = {"protocol": "artnet", "host": "", "adapter": "", "error": "", "frames": 0}
        self.dmx_lock = threading.Lock()
        self.dmx_sock = None
        self.dmx_sock_for = None
        self.osc_sock = None
        self.osc_thread = None
        self.out_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.out_sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        self.last_sent_state = {}
        self.remote_server = None
        self.dmx_seq = 0
        self.osc_received = 0
        self.closed = False
        self.tempo = None
        self.tempo_version = 0
        self.tempo_sync = TempoSync(self.set_tempo_report)
        self.video = VideoOut()
        self.video_in = NdiInput()

    def set_tempo_report(self, report):
        with self.cond:
            self.tempo = report
            self.tempo_version += 1
            self.cond.notify_all()

    @property
    def leader(self):
        return self.studio_tokens[0] if self.studio_tokens else None

    def open_studio(self):
        token = secrets.token_urlsafe(24)
        with self.config_lock, self.cond:
            self.studio_tokens.append(token)
            self.studio_streams = len(self.studio_tokens)
            self.cond.notify_all()
        return token

    def close_studio(self, token):
        with self.config_lock, self.cond:
            if token == self.leader:
                self.config_revision = 0
            if token in self.studio_tokens:
                self.studio_tokens.remove(token)
            self.studio_streams = len(self.studio_tokens)
            self.cond.notify_all()

    def configure_studio(self, token, revision, cfg):
        # Authorize after reading the request body. The election and application
        # share a lock so an earlier leader cannot write after the handoff.
        with self.config_lock:
            if not token or token != self.leader or self.closed:
                return 403
            if revision <= self.config_revision:
                return 409
            self.configure(cfg)
            self.config_revision = revision
            return 200

    def count_remote(self, delta):
        with self.cond:
            self.remote_streams = max(0, self.remote_streams + delta)

    def tempo_event(self):
        t = self.tempo
        if not t:
            return None
        age = max(0.0, time.monotonic() - t["at"]) * 1000
        return {"kind": "tempo", "source": t["source"], "bpm": t["bpm"], "beat": t["beat"], "ageMs": round(age, 2),
                "peers": t.get("peers", 0), "player": t.get("player"), "playing": t.get("playing", True)}

    # Commands flow to the studio's event stream.
    def push(self, cmd, source):
        cmd = clean_command(cmd)
        if cmd is None:
            return False
        with self.cond:
            self.seq += 1
            self.commands.append((self.seq, dict(cmd, source=source)))
            self.cond.notify_all()
        return True

    def set_state(self, state):
        with self.cond:
            previous = self.state
            self.state = state
            self.state_version += 1
            self.studio_seen = time.time()
            self.cond.notify_all()
        target = self.osc_target()
        if target:
            for msg in state_messages(state, self.last_sent_state):
                try:
                    self.out_sock.sendto(msg, target)
                except OSError as exc:
                    self.osc["error"] = "OSC feedback: " + str(exc)
            self.last_sent_state = state
        return previous

    def set_preview(self, data):
        with self.cond:
            self.preview = data
            self.preview_version += 1
            self.cond.notify_all()

    def osc_target(self):
        host, port = self.osc.get("outHost"), self.osc.get("outPort")
        if not self.osc.get("enabled") or not host or not valid_host(host):
            return None
        return (host, port)

    # Configuration from the studio.
    def configure(self, cfg):
        if not isinstance(cfg, dict):
            return
        osc = cfg.get("osc")
        if isinstance(osc, dict):
            port = osc.get("port")
            want = {
                "enabled": bool(osc.get("enabled")),
                "port": port if isinstance(port, int) and 1024 <= port <= 65535 else 9000,
                "outHost": osc.get("outHost") if valid_host(osc.get("outHost") or "x") else "",
                "outPort": osc.get("outPort") if isinstance(osc.get("outPort"), int) and 1 <= osc.get("outPort") <= 65535 else 9001,
            }
            restart = want["enabled"] != self.osc["enabled"] or want["port"] != self.osc["port"]
            self.osc.update(want)
            if restart:
                self.restart_osc()
        pin = cfg.get("pin")
        if isinstance(pin, str):
            new_pin = pin if pin.isdigit() and 4 <= len(pin) <= 12 else self.generated_pin
            if new_pin != self.pin:
                with self.cond:
                    self.pin = new_pin
                    self.failures.clear()
                    # Phones signed in with the old PIN lose their live stream.
                    self.cond.notify_all()
        remote = cfg.get("remote")
        if isinstance(remote, dict):
            port = remote.get("port")
            port = port if isinstance(port, int) and 1024 <= port <= 65535 and port != self.studio_port else 4864
            enabled = bool(remote.get("enabled"))
            if enabled != self.remote["enabled"] or port != self.remote["port"]:
                self.remote["port"] = port
                self.remote["enabled"] = enabled
                self.restart_remote()
        dmx = cfg.get("dmx")
        if isinstance(dmx, dict):
            host = dmx.get("host") or ""
            adapter = dmx.get("adapter") or ""
            try:
                adapter = str(ipaddress.IPv4Address(adapter)) if adapter else ""
            except ValueError:
                adapter = ""
            with self.dmx_lock:
                self.dmx.update(protocol="sacn" if dmx.get("protocol") == "sacn" else "artnet",
                                host=host if host == "" or valid_host(host) else "", adapter=adapter)
        sync = cfg.get("sync")
        if isinstance(sync, dict):
            changed = self.tempo_sync.configure(sync.get("mode"), sync.get("player") if isinstance(sync.get("player"), int) else 0)
            if changed:
                with self.cond:
                    self.tempo = None
        video = cfg.get("video")
        if isinstance(video, dict):
            self.video.configure(video)

    def restart_osc(self):
        if self.osc_sock:
            try:
                self.osc_sock.close()
            except OSError:
                pass
            self.osc_sock = None
        self.osc["error"] = ""
        if not self.osc["enabled"] or self.closed:
            return
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.bind(("0.0.0.0", self.osc["port"]))
        except OSError as exc:
            self.osc["error"] = "Cannot listen for OSC on port %d (%s)." % (self.osc["port"], exc.strerror or exc)
            return
        self.osc_sock = sock
        self.osc_thread = threading.Thread(target=self._osc_loop, args=(sock,), daemon=True)
        self.osc_thread.start()

    def _osc_loop(self, sock):
        while self.osc_sock is sock:
            try:
                data, _ = sock.recvfrom(65535)
            except OSError:
                return
            try:
                for address, args in osc_parse(data):
                    cmd = osc_to_command(address, args)
                    if cmd:
                        self.osc_received += 1
                        self.push(cmd, "osc")
            except (ValueError, struct.error, IndexError):
                continue

    def restart_remote(self):
        if self.remote_server:
            server = self.remote_server
            self.remote_server = None
            threading.Thread(target=server.shutdown, daemon=True).start()
            server.server_close()
            with self.cond:
                # Ends the live streams of phones on the old server.
                self.cond.notify_all()
        self.remote["error"] = ""
        self.remote["addresses"] = []
        if not self.remote["enabled"] or self.closed:
            return
        try:
            server = RemoteServer(("0.0.0.0", self.remote["port"]), RemoteHandler, self)
        except OSError as exc:
            self.remote["error"] = "Cannot open the remote on port %d (%s)." % (self.remote["port"], exc.strerror or exc)
            return
        self.remote_server = server
        self.remote["addresses"] = ["http://%s:%d/" % (ip, self.remote["port"]) for ip in lan_addresses()]
        threading.Thread(target=server.serve_forever, daemon=True).start()

    def dmx_socket(self):
        """The socket lights go out on: bound to the chosen adapter, if any."""
        adapter = self.dmx["adapter"]
        if not adapter:
            return self.out_sock, ""
        if self.dmx_sock_for != adapter:
            if self.dmx_sock:
                self.dmx_sock.close()
            self.dmx_sock, self.dmx_sock_for = None, None
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                sock.bind((adapter, 0))
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(adapter))
            except OSError as exc:
                sock.close()
                return None, "Lights: this computer has no network adapter with the address %s (%s)." % (adapter, exc.strerror or exc)
            self.dmx_sock, self.dmx_sock_for = sock, adapter
        return self.dmx_sock, ""

    def send_dmx(self, universes):
        with self.dmx_lock:
            host, proto = self.dmx["host"], self.dmx["protocol"]
            self.dmx_seq = (self.dmx_seq + 1) % 256
            seq = self.dmx_seq or 1
            sock, problem = self.dmx_socket()
            sent, skipped, failures = [], set(), {}
            if sock is not None:
                if proto == "artnet" and not host:
                    host = broadcast_for(self.dmx["adapter"])
                for universe, data in universes:
                    if proto == "sacn" and not 1 <= universe <= 63999:
                        skipped.add(universe)
                        continue
                    try:
                        if proto == "sacn":
                            sock.sendto(sacn_packet(universe, data, seq), (host or sacn_multicast(universe), SACN_PORT))
                        else:
                            sock.sendto(artnet_packet(universe, data, seq), (host, ARTNET_PORT))
                    except OSError as exc:
                        failures.setdefault(exc.strerror or str(exc), []).append(universe)
                    else:
                        sent.append(universe)
                if sent:
                    self.dmx["frames"] += 1
            problems = [problem] if problem else []
            if skipped:
                problems.append("Lights: sACN universes run from 1 to 63999, so universe %s was not sent. "
                                "Renumber those lights or switch to Art-Net." % ", ".join(map(str, sorted(skipped))))
            for reason, failed in failures.items():
                problems.append("Lights: could not send universe %s (%s)." % (", ".join(map(str, failed)), reason))
            error = " ".join(problems)
            self.dmx["error"] = error
            return {"ok": not error, "error": error, "sent": sent}

    def info(self):
        return {
            "bridge": 1,
            "studioConnected": self.studio_streams > 0,
            "remoteClients": self.remote_streams,
            "pin": self.pin,
            "osc": {k: self.osc[k] for k in ("enabled", "port", "outHost", "outPort", "error")} | {"received": self.osc_received},
            "remote": dict(self.remote),
            "dmx": dict(self.dmx),
            "addresses": lan_addresses(),
            "sync": self.tempo_sync.info(),
            "video": self.video.info(),
        }

    def check_pin(self, ip, pin):
        now = time.time()
        if len(self.failures) > 1024:
            self.failures = {k: v for k, v in self.failures.items() if v[1] > now}
        fails, until = self.failures.get(ip, (0, 0))
        if until > now:
            return False
        if isinstance(pin, str) and hmac.compare_digest(pin.encode(), self.pin.encode()):
            self.failures.pop(ip, None)
            return True
        fails += 1
        self.failures[ip] = (0, now + 60) if fails >= 8 else (fails, 0)
        return False

    def close(self):
        self.closed = True
        self.tempo_sync.stop()
        self.video.close()
        self.video_in.close()
        self.osc["enabled"] = False
        self.restart_osc()
        self.remote["enabled"] = False
        self.restart_remote()
        self.out_sock.close()
        if self.dmx_sock:
            self.dmx_sock.close()
            self.dmx_sock = None
        with self.cond:
            self.cond.notify_all()


def broadcast_for(adapter):
    """Art-Net broadcast address for an adapter address. Art-Net networks use
    2.x.x.x and 10.x.x.x with a /8 mask; anything else is taken as a /24.
    Without an adapter, the limited broadcast goes out on the default route."""
    if not adapter:
        return "255.255.255.255"
    parts = adapter.split(".")
    if parts[0] in ("2", "10"):
        return parts[0] + ".255.255.255"
    return ".".join(parts[:3]) + ".255"


_lan_cache = [0.0, []]


def lan_addresses(max_age=10.0):
    now = time.monotonic()
    if now - _lan_cache[0] < max_age and _lan_cache[1]:
        return list(_lan_cache[1])
    found = _find_lan_addresses()
    _lan_cache[0], _lan_cache[1] = now, found
    return list(found)


def _find_lan_addresses():
    found = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        found.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in found and not ip.startswith("127."):
                found.append(ip)
    except OSError:
        pass
    return found or ["127.0.0.1"]


# ── HTTP plumbing shared by the studio and remote servers ──────────────────

def send_json(handler, obj, status=200):
    body = json.dumps(obj).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


def read_body(handler, limit=MAX_BODY):
    try:
        length = int(handler.headers.get("Content-Length", "0"))
    except ValueError:
        return None
    if length < 0 or length > limit:
        return None
    return handler.rfile.read(length)


def read_json(handler, limit=65536):
    if not handler.headers.get("Content-Type", "").startswith("application/json"):
        return None
    body = read_body(handler, limit)
    if body is None:
        return None
    try:
        return json.loads(body)
    except ValueError:
        return None


def peer_gone(sock):
    """True when the client closed its end. Event-stream clients never send
    anything after the request, so a readable socket means end of file."""
    try:
        readable, _, _ = select.select([sock], [], [], 0)
        return bool(readable) and sock.recv(1, socket.MSG_PEEK) == b""
    except (OSError, ValueError):
        return True


def stream(handler, hub, produce, keepalive=15.0, on_open=None, on_close=None, alive=None, poll=0.5):
    """Server-sent events. produce(cursor) -> (events, cursor) under hub.cond.

    The stream ends when the hub closes, alive() turns false or the client
    goes away. A closed client is noticed within `poll` seconds rather than at
    the next keepalive, so a closed studio tab hands over the bridge quickly."""
    handler.send_response(200)
    handler.send_header("Content-Type", "text/event-stream")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Accel-Buffering", "no")
    handler.end_headers()
    handler.close_connection = True
    if on_open:
        on_open()
    cursor = None
    sock = handler.connection
    ok = lambda: not hub.closed and (alive is None or alive())
    try:
        handler.wfile.write(b"retry: 1500\n\n")
        handler.wfile.flush()
        while ok():
            quiet_until = time.monotonic() + keepalive
            with hub.cond:
                events, cursor = produce(cursor)
                while not events and ok() and time.monotonic() < quiet_until:
                    hub.cond.wait(poll)
                    if peer_gone(sock):
                        return
                    events, cursor = produce(cursor)
            if not ok():
                break
            payload = b"".join(b"data: " + json.dumps(e).encode("utf-8") + b"\n\n" for e in events) or b": keepalive\n\n"
            handler.wfile.write(payload)
            handler.wfile.flush()
    except (OSError, ValueError):
        pass
    finally:
        if on_close:
            on_close()


def state_stream(hub):
    def produce(cursor):
        if cursor == hub.state_version:
            return [], cursor
        return [{"kind": "state", "state": hub.state}], hub.state_version
    return produce


class StudioApi:
    """Mixed into the studio's request handler. Only this computer's studio page may call it."""

    hub = None

    def local_studio(self, write=False):
        try:
            ip = ipaddress.ip_address(self.client_address[0])
        except ValueError:
            return False
        if not ip.is_loopback:
            return False
        port = self.server.server_address[1]
        host = self.headers.get("Host", "")
        if host not in ("127.0.0.1:%d" % port, "localhost:%d" % port, "[::1]:%d" % port):
            return False
        origin = self.headers.get("Origin")
        if origin and origin != "http://" + host:
            return False
        if write and self.headers.get("X-Prism-Bridge") != "1":
            return False
        return True

    def handle_api(self, method):
        path = urllib.parse.urlsplit(self.path).path
        hub = self.hub
        if not path.startswith("/api/") or hub is None:
            return False
        if not self.local_studio(write=method == "POST"):
            self.send_error(403, "Forbidden")
            return True
        if method == "GET" and path == "/api/info":
            send_json(self, hub.info())
        elif method == "GET" and path == "/api/state":
            send_json(self, hub.state)
        elif method == "GET" and path == "/api/events":
            token = []
            def produce(cursor):
                if cursor is None:
                    cursor = (hub.seq, hub.tempo_version, None)
                lead = hub.leader == token[0]
                items = []
                if lead != cursor[2]:
                    # Tells the tab whether it is the one in charge of the bridge.
                    items.append({"kind": "role", "lead": lead, "studios": len(hub.studio_tokens), "token": token[0]})
                if lead:
                    items += [dict(c, kind="command") for s, c in hub.commands if s > cursor[0]]
                if hub.tempo_version != cursor[1]:
                    tempo = hub.tempo_event()
                    if tempo:
                        items.append(tempo)
                return items, (hub.seq, hub.tempo_version, lead)
            def opened():
                token.append(hub.open_studio())
            def closed():
                if token:
                    hub.close_studio(token[0])
            stream(self, hub, produce, on_open=opened, on_close=closed)
        elif method == "GET" and path == "/api/video-in/sources":
            send_json(self, hub.video_in.info())
        elif method == "GET" and path == "/api/video-in/frame":
            self.send_video_in(hub)
        elif method == "POST" and path == "/api/state":
            data = read_json(self, 262144)
            if not isinstance(data, dict):
                return send_json(self, {"error": "Expected a JSON object."}, 400) or True
            hub.set_state(data)
            send_json(self, {"ok": True, "remoteClients": hub.remote_streams})
        elif method == "POST" and path == "/api/command":
            ok = hub.push(read_json(self), "api")
            send_json(self, {"ok": ok}, 200 if ok else 400)
        elif method == "POST" and path == "/api/config":
            data = read_json(self)
            try:
                revision = int(self.headers.get("X-Prism-Config-Revision", "0"))
            except ValueError:
                revision = 0
            if not isinstance(data, dict) or revision < 1:
                send_json(self, {"error": "Expected studio settings and a configuration revision."}, 400)
            else:
                code = hub.configure_studio(self.headers.get("X-Prism-Studio"), revision, data)
                if code == 200:
                    send_json(self, hub.info())
                elif code == 403:
                    send_json(self, {"error": "This studio tab is not in charge of the bridge."}, code)
                else:
                    send_json(self, {"error": "A newer bridge configuration is already active."}, code)
        elif method == "POST" and path == "/api/preview":
            if self.headers.get("Content-Type") != "image/jpeg":
                send_json(self, {"error": "Expected image/jpeg."}, 415)
            else:
                data = read_body(self, 512 * 1024)
                if data is None:
                    send_json(self, {"error": "Preview too large."}, 413)
                else:
                    hub.set_preview(data)
                    send_json(self, {"ok": True})
        elif method == "POST" and path == "/api/dmx":
            if self.headers.get("Content-Type") != "application/octet-stream":
                send_json(self, {"error": "Expected application/octet-stream."}, 415)
            else:
                frame = parse_dmx_frame(read_body(self, MAX_DMX_UNIVERSES * 516) or b"\0")
                if frame is None:
                    send_json(self, {"error": "Malformed DMX frame."}, 400)
                else:
                    send_json(self, hub.send_dmx(frame))
        elif method == "POST" and path == "/api/tempo":
            data = read_json(self) or {}
            bpm = data.get("bpm")
            ok = isinstance(bpm, (int, float)) and not isinstance(bpm, bool) and 20 <= bpm <= 300 and hub.tempo_sync.set_tempo(float(bpm))
            send_json(self, {"ok": bool(ok)})
        elif method == "POST" and path == "/api/frame":
            self.receive_frame(hub)
        elif method == "POST" and path == "/api/pjlink":
            data = read_json(self) or {}
            port = data.get("port", 4352)
            result = pjlink(data.get("host"), data.get("command"), data.get("password") or "",
                            port if isinstance(port, int) else 4352, value=data.get("value"))
            send_json(self, result)
        else:
            self.send_error(404, "Not found")
        return True


    def send_video_in(self, hub):
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        source = (query.get("source") or [""])[0][:256]
        try:
            after = int((query.get("after") or ["0"])[0])
        except ValueError:
            after = 0
        preview = (query.get("preview") or [""])[0] == "1"
        got = hub.video_in.latest(source, after, preview, wait=0.25)
        if got is None:
            self.send_response(204)
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Video-Error", hub.video_in.error[:200].encode("ascii", "replace").decode())
            self.end_headers()
            return
        seq, width, height, frame = got
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(len(frame)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Width", str(width))
        self.send_header("X-Frame-Height", str(height))
        self.send_header("X-Frame-Seq", str(seq))
        self.end_headers()
        self.wfile.write(frame)

    def receive_frame(self, hub):
        if self.headers.get("Content-Type") != "application/octet-stream":
            return send_json(self, {"error": "Expected application/octet-stream."}, 415)
        try:
            width = int(self.headers.get("X-Frame-Width", "0"))
            height = int(self.headers.get("X-Frame-Height", "0"))
            fps = float(self.headers.get("X-Frame-Rate", "30"))
            length = int(self.headers.get("Content-Length", "-1"))
        except ValueError:
            return send_json(self, {"error": "Bad frame headers."}, 400)
        if not (1 <= width <= MAX_WIDTH and 1 <= height <= MAX_HEIGHT and length == width * height * 4):
            return send_json(self, {"error": "Frame size does not match its width and height."}, 400)
        frame = bytearray(length)
        view = memoryview(frame)
        got = 0
        while got < length:
            n = self.rfile.readinto(view[got:])
            if not n:
                return send_json(self, {"error": "Frame cut short."}, 400)
            got += n
        if hub.video.active():
            hub.video.submit(frame, width, height, fps if 1 <= fps <= 120 else 30.0)
        send_json(self, {"ok": True, "active": hub.video.active()})


class RemoteServer(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, handler, hub):
        self.hub = hub
        super().__init__(address, handler)


class RemoteHandler(http.server.BaseHTTPRequestHandler):
    """The phone remote: a few static files and a PIN-protected API, nothing else."""

    server_version = "PrismRemote/1"

    def log_message(self, fmt, *args):
        pass

    def pin_ok(self):
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        pin = self.headers.get("X-Prism-Pin") or (query.get("pin") or [""])[0]
        return self.server.hub.check_pin(self.client_address[0], pin)

    def static(self, name):
        target = ROOT / name
        try:
            data = target.read_bytes()
        except OSError:
            return self.send_error(404, "Not found")
        self.send_response(200)
        self.send_header("Content-Type", REMOTE_FILES[name])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        hub = self.server.hub
        path = urllib.parse.urlsplit(self.path).path
        if path in ("/", "/index.html"):
            return self.static("control.html")
        if path.lstrip("/") in REMOTE_FILES:
            return self.static(path.lstrip("/"))
        if not path.startswith("/api/"):
            return self.send_error(404, "Not found")
        if not self.pin_ok():
            return send_json(self, {"error": "Wrong PIN."}, 401)
        if path == "/api/state":
            return send_json(self, hub.state)
        if path == "/api/stream":
            server, pin = self.server, hub.pin
            def opened():
                hub.count_remote(1)
            def closed():
                hub.count_remote(-1)
            def alive():
                # Turning the remote off or changing the PIN signs phones out.
                return hub.remote_server is server and hub.pin == pin
            return stream(self, hub, state_stream(hub), on_open=opened, on_close=closed, alive=alive)
        if path == "/api/preview.jpg":
            data = hub.preview
            if not data:
                return self.send_error(404, "No preview yet")
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return self.wfile.write(data)
        return self.send_error(404, "Not found")

    def do_POST(self):
        path = urllib.parse.urlsplit(self.path).path
        if path != "/api/command":
            return self.send_error(404, "Not found")
        if not self.pin_ok():
            return send_json(self, {"error": "Wrong PIN."}, 401)
        ok = self.server.hub.push(read_json(self), "remote")
        return send_json(self, {"ok": ok}, 200 if ok else 400)
