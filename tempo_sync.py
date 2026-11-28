"""Tempo from other music software, for the control bridge. Standard library only.

Two followers report tempo and beat position to the studio:

  * Ableton Link, through the LinkPython module when it is installed
    (``pip install LinkPython-extern``) or else through Carabiner, the small
    Link-to-TCP helper from Deep Symmetry, on 127.0.0.1:17000. Link is also how
    rekordbox, Serato, Traktor, djay, VirtualDJ, Engine DJ, Ableton Live,
    Bitwig and many phone apps share their tempo.
  * Pioneer Pro DJ Link beat packets (CDJ and XDJ players, mixers and rekordbox
    in performance mode) broadcast on UDP port 50001 of the local network.

Both run on background threads and call ``report(dict)`` with
``{"source", "bpm", "beat", "at", "peers", "player", "playing"}``, where
``beat`` is the beat count at time ``at`` (``time.monotonic()``).
"""
import re
import socket
import threading
import time

CARABINER_PORT = 17000
PRODJLINK_PORT = 50001
PRODJLINK_STATUS_PORT = 50002
STATUS_PLAYING, STATUS_MASTER, STATUS_SYNC, STATUS_ON_AIR = 0x40, 0x20, 0x10, 0x08
MASTER_STALE = 3.0
PRODJLINK_MAGIC = b"Qspt1WmJOL"
STATUS_RE = re.compile(r"status\s*\{(.*)\}")
FIELD_RE = re.compile(r":([a-z-]+)\s+([^\s}]+)")


# ── Pro DJ Link ─────────────────────────────────────────────────────────────

def parse_beat_packet(data):
    """Return a beat report from a Pro DJ Link beat packet, or None."""
    if len(data) < 0x60 or data[:10] != PRODJLINK_MAGIC or data[0x0A] != 0x28:
        return None
    name = data[0x0B:0x1F].split(b"\0", 1)[0].decode("ascii", "replace").strip()
    player = data[0x21]
    next_beat_ms = int.from_bytes(data[0x24:0x28], "big")
    pitch = int.from_bytes(data[0x54:0x58], "big")
    track_bpm = int.from_bytes(data[0x5A:0x5C], "big") / 100.0
    beat_in_bar = data[0x5C]
    if not 1 <= beat_in_bar <= 4 or track_bpm <= 0 or track_bpm == 0xFFFF / 100.0:
        return None
    bpm = track_bpm * pitch / 0x100000 if pitch else track_bpm
    if not 20 <= bpm <= 400:
        return None
    return {
        "player": player,
        "name": name,
        "bpm": round(bpm, 2),
        "trackBpm": track_bpm,
        "pitch": round((pitch / 0x100000 - 1) * 100, 2) if pitch else 0.0,
        "beatInBar": beat_in_bar,
        "nextBeatMs": next_beat_ms if next_beat_ms != 0xFFFFFFFF else None,
    }


def parse_status_packet(data):
    """Return {"player", "master", "playing", "onAir"} from a CDJ status packet, or None.

    Players send these to port 50002 of the devices they know about. Prism
    Stage only listens (it never announces itself as a player), so they arrive
    only where the network or the gear delivers them here, for example older
    players or a mirrored switch port. When they do, auto mode follows the
    tempo master instead of guessing."""
    if len(data) < 0x8A or data[:10] != PRODJLINK_MAGIC or data[0x0A] != 0x0A:
        return None
    flags = data[0x89]
    return {
        "player": data[0x21],
        "master": bool(flags & STATUS_MASTER),
        "playing": bool(flags & STATUS_PLAYING),
        "onAir": bool(flags & STATUS_ON_AIR),
    }


class BeatCounter:
    """Turns beat-in-bar ticks into a running beat count that stays on the bar."""

    def __init__(self):
        self.count = None
        self.at = 0.0
        self.player = None

    def tick(self, beat_in_bar, bpm, now, player=None):
        expected = None
        if self.count is not None and player == self.player:
            expected = self.count + max(1, round((now - self.at) * bpm / 60.0))
        if expected is None:
            # First beat (or a new player): start a fresh bar count.
            count = 1000 * 4 + (beat_in_bar - 1)
        else:
            count = expected
            # Snap to the bar position the player reports.
            off = (count - (beat_in_bar - 1)) % 4
            if off:
                count += 4 - off if off >= 2 else -off
            if count <= self.count:
                count += 4
        self.count, self.at, self.player = count, now, player
        return count


class ProDjLinkFollower:
    def __init__(self, report, player=0, port=PRODJLINK_PORT, status_port=PRODJLINK_STATUS_PORT):
        self.report = report
        self.player = player
        self.port = port
        self.status_port = status_port
        self.sock = None
        self.error = ""
        self.devices = {}
        self.counter = BeatCounter()
        self.following = None
        self.last_beat = 0.0
        self.status_sock = None
        self.master = None
        self.master_seen = 0.0

    def handle_status(self, data, now=None):
        now = time.monotonic() if now is None else now
        status = parse_status_packet(data)
        if not status:
            return None
        if status["master"]:
            self.master, self.master_seen = status["player"], now
        elif self.master == status["player"]:
            self.master = None
        return status

    def current_master(self, now):
        return self.master if self.master is not None and now - self.master_seen < MASTER_STALE else None

    def _start_status(self):
        # Optional: another app on this computer (rekordbox) may hold the port.
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(("0.0.0.0", self.status_port))
        except OSError:
            return
        sock.settimeout(1.0)
        self.status_sock = sock
        threading.Thread(target=self._status_loop, args=(sock,), daemon=True).start()

    def _status_loop(self, sock):
        while self.status_sock is sock:
            try:
                data, _ = sock.recvfrom(2048)
            except socket.timeout:
                continue
            except OSError:
                return
            try:
                self.handle_status(data)
            except (ValueError, IndexError):
                continue

    def start(self):
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if hasattr(socket, "SO_REUSEPORT"):
                try:
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
                except OSError:
                    pass
            sock.bind(("0.0.0.0", self.port))
        except OSError as exc:
            self.error = "Cannot listen for Pro DJ Link on port %d (%s). Close other apps that use it, such as rekordbox's own lighting link." % (
                self.port, exc.strerror or exc)
            return False
        sock.settimeout(1.0)
        self.sock = sock
        threading.Thread(target=self._loop, args=(sock,), daemon=True).start()
        if self.status_port:
            self._start_status()
        return True

    def stop(self):
        for name in ("sock", "status_sock"):
            sock = getattr(self, name)
            setattr(self, name, None)
            if sock:
                try:
                    sock.close()
                except OSError:
                    pass

    def handle(self, data, now=None):
        now = time.monotonic() if now is None else now
        beat = parse_beat_packet(data)
        if not beat:
            return None
        self.devices[beat["player"]] = dict(beat, seen=now)
        if self.player and beat["player"] != self.player:
            return None
        if not self.player:
            # Auto: the tempo master when the players say who it is, else stay
            # with the player we follow while it keeps beating.
            master = self.current_master(now)
            if master is not None and master in self.devices and now - self.devices[master]["seen"] < 2.0:
                if beat["player"] != master:
                    return None
            elif self.following not in (None, beat["player"]) and now - self.last_beat < 2.0:
                return None
        self.following = beat["player"]
        self.last_beat = now
        count = self.counter.tick(beat["beatInBar"], beat["bpm"], now, beat["player"])
        out = {
            "source": "djlink",
            "bpm": beat["bpm"],
            "beat": float(count),
            "at": now,
            "peers": len([d for d in self.devices.values() if now - d["seen"] < 5]),
            "player": beat["player"],
            "playerName": beat["name"],
            "pitch": beat["pitch"],
            "playing": True,
            "master": self.current_master(now),
        }
        self.report(out)
        return out

    def _loop(self, sock):
        while self.sock is sock:
            try:
                data, _ = sock.recvfrom(2048)
            except socket.timeout:
                continue
            except OSError:
                return
            try:
                self.handle(data)
            except (ValueError, IndexError):
                continue


# ── Ableton Link ────────────────────────────────────────────────────────────

def parse_carabiner(line):
    """Parse a Carabiner status line into a dict, or None."""
    m = STATUS_RE.search(line)
    if not m:
        return None
    out = {}
    for key, value in FIELD_RE.findall(m.group(1)):
        try:
            out[key] = float(value)
        except ValueError:
            out[key] = value
    if "bpm" not in out:
        return None
    return out


class CarabinerClient:
    """Talks to Carabiner over TCP. Reports Link tempo and beat, sends tempo changes."""

    def __init__(self, report, host="127.0.0.1", port=CARABINER_PORT, poll=0.25):
        self.report = report
        self.host = host
        self.port = port
        self.poll = poll
        self.sock = None
        self.running = False
        self.error = ""
        self.lock = threading.Lock()

    def start(self):
        self.running = True
        threading.Thread(target=self._loop, daemon=True).start()
        return True

    def stop(self):
        self.running = False
        self._close()

    def _close(self):
        sock, self.sock = self.sock, None
        if sock:
            try:
                sock.close()
            except OSError:
                pass

    def send(self, text):
        with self.lock:
            if not self.sock:
                return False
            try:
                self.sock.sendall((text + "\n").encode("ascii"))
                return True
            except OSError:
                self._close()
                return False

    def set_tempo(self, bpm):
        return self.send("bpm %.3f" % bpm)

    def handle_line(self, line, now=None):
        status = parse_carabiner(line)
        if not status:
            return None
        out = {
            "source": "link",
            "bpm": round(status["bpm"], 3),
            "beat": float(status.get("beat", 0.0)),
            "at": time.monotonic() if now is None else now,
            "peers": int(status.get("peers", 0)),
            "player": None,
            "playing": True,
            "via": "Carabiner",
        }
        self.report(out)
        return out

    def _loop(self):
        while self.running:
            try:
                sock = socket.create_connection((self.host, self.port), timeout=2)
            except OSError:
                self.error = "Carabiner is not running on port %d. Start it, or install LinkPython." % self.port
                time.sleep(2)
                continue
            self.error = ""
            sock.settimeout(self.poll)
            self.sock = sock
            buf = b""
            last_poll = 0.0
            while self.running and self.sock is sock:
                now = time.monotonic()
                if now - last_poll >= self.poll:
                    last_poll = now
                    if not self.send("status"):
                        break
                try:
                    chunk = sock.recv(4096)
                except socket.timeout:
                    continue
                except OSError:
                    break
                if not chunk:
                    break
                buf = (buf + chunk)[-16384:]
                while b"\n" in buf or b"}" in buf:
                    cut = buf.find(b"}")
                    nl = buf.find(b"\n")
                    end = min(i for i in (cut, nl) if i >= 0) + 1
                    line, buf = buf[:end], buf[end:]
                    self.handle_line(line.decode("ascii", "replace"))
            self._close()
            if self.running:
                self.error = "Lost Carabiner. Reconnecting."
                time.sleep(1)


class LinkPythonClient:
    """Native Ableton Link through the LinkPython module (``import link``)."""

    def __init__(self, report, module, quantum=4, rate=0.05):
        self.report = report
        self.module = module
        self.quantum = quantum
        self.rate = rate
        self.link = None
        self.running = False
        self.error = ""

    def start(self):
        try:
            self.link = self.module.Link(120.0)
            self.link.enabled = True
            try:
                self.link.startStopSyncEnabled = True
            except AttributeError:
                pass
        except Exception as exc:  # The native module can fail in many ways.
            self.error = "Ableton Link could not start: %s" % exc
            return False
        self.running = True
        threading.Thread(target=self._loop, daemon=True).start()
        return True

    def stop(self):
        self.running = False
        if self.link:
            try:
                self.link.enabled = False
            except Exception:
                pass

    def set_tempo(self, bpm):
        if not self.link:
            return False
        try:
            state = self.link.captureSessionState()
            state.setTempo(float(bpm), self.link.clock().micros())
            self.link.commitSessionState(state)
            return True
        except Exception:
            return False

    def sample(self):
        state = self.link.captureSessionState()
        micros = self.link.clock().micros()
        playing = True
        try:
            playing = bool(state.isPlaying())
        except AttributeError:
            pass
        return {
            "source": "link",
            "bpm": round(state.tempo(), 3),
            "beat": float(state.beatAtTime(micros, self.quantum)),
            "at": time.monotonic(),
            "peers": int(self.link.numPeers()),
            "player": None,
            "playing": playing,
            "via": "LinkPython",
        }

    def _loop(self):
        while self.running:
            try:
                self.report(self.sample())
            except Exception as exc:
                self.error = "Ableton Link: %s" % exc
            time.sleep(self.rate)


def load_link_module():
    try:
        import link  # type: ignore
        if hasattr(link, "Link"):
            return link
    except Exception:
        pass
    return None


class TempoSync:
    """Owns whichever follower the studio asked for and keeps the latest report."""

    def __init__(self, on_report, link_module=None, carabiner_port=CARABINER_PORT, djlink_port=PRODJLINK_PORT,
                 djlink_status_port=PRODJLINK_STATUS_PORT):
        self.on_report = on_report
        self.link_module = link_module if link_module is not None else load_link_module()
        self.carabiner_port = carabiner_port
        self.djlink_port = djlink_port
        self.djlink_status_port = djlink_status_port
        self.mode = "off"
        self.player = 0
        self.follower = None
        self.latest = None

    def _report(self, data):
        self.latest = data
        self.on_report(data)

    def configure(self, mode, player=0):
        mode = mode if mode in ("off", "link", "djlink") else "off"
        player = player if isinstance(player, int) and 0 <= player <= 6 else 0
        """Switches follower. Returns True when the follower changed."""
        if mode == self.mode and player == self.player and (self.follower or mode == "off"):
            return False
        self.stop()
        self.mode, self.player = mode, player
        if mode == "link":
            if self.link_module:
                self.follower = LinkPythonClient(self._report, self.link_module)
            else:
                self.follower = CarabinerClient(self._report, port=self.carabiner_port)
        elif mode == "djlink":
            self.follower = ProDjLinkFollower(self._report, player, port=self.djlink_port,
                                              status_port=self.djlink_status_port)
        if self.follower:
            self.follower.start()
        return True

    def set_tempo(self, bpm):
        if self.mode == "link" and self.follower and hasattr(self.follower, "set_tempo"):
            return self.follower.set_tempo(bpm)
        return False

    def stop(self):
        if self.follower:
            self.follower.stop()
        self.follower = None
        self.latest = None

    def info(self):
        f = self.follower
        via = ""
        if self.mode == "link":
            via = "LinkPython" if self.link_module else "Carabiner"
        latest = self.latest
        fresh = latest is not None and time.monotonic() - latest["at"] < 3
        out = {
            "mode": self.mode,
            "via": via,
            "error": getattr(f, "error", "") if f else "",
            "connected": bool(fresh),
            "bpm": latest["bpm"] if fresh else None,
            "peers": latest["peers"] if fresh else 0,
            "player": latest.get("player") if fresh else None,
        }
        if self.mode == "djlink" and f:
            now = time.monotonic()
            out["devices"] = sorted(
                ({"player": d["player"], "name": d["name"], "bpm": d["bpm"]} for d in list(f.devices.values()) if now - d["seen"] < 5),
                key=lambda d: d["player"])
            out["master"] = f.current_master(time.monotonic())
        return out
