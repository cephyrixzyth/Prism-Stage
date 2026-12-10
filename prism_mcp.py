#!/usr/bin/env python3
"""Prism Stage MCP server: lets an AI assistant run the show through the control bridge.

Start Prism Stage with launch.py and open the studio, then register this file with an
MCP client as a stdio server, for example:

    claude mcp add prism-stage -- python3 /path/to/prism-stage/prism_mcp.py

It speaks the Model Context Protocol over standard input and output, uses only the
Python standard library, and forwards each tool call to the launcher's local REST API
(see docs/control-bridge.md). Set PRISM_URL if the studio is not on
http://127.0.0.1:4863/.
"""

import json
import os
import sys
import urllib.error
import urllib.request

SERVER_INFO = {"name": "prism-stage", "version": "1.0.0"}
PROTOCOL_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
TIMEOUT = 5

# Actions a remote controller may run. Opening windows, fullscreen, Learn, Settings
# and help need a click in the studio, so they are left out (REMOTE_BLOCKED in
# bridge-client.js).
ACTIONS = [
    "togglePlay", "blackout", "fadeBlack", "freeze", "nextCue", "cutCue", "prevCue",
    "nextScene", "prevScene", "randomScene", "speedUp", "speedDown", "speedReset",
    "dimUp", "dimDown", "tap", "autopilot", "strobe", "xfadeAuto", "swapAB",
    "textNext", "textPrev", "textClear", "fxReset", "still", "record",
]
# [id, label, min, max], matching TARGETS in performance-model.js.
CONTROLS = [
    ("control.intensity", "Intensity", 0, 1),
    ("control.scale", "Scale", 0, 1),
    ("control.motion", "Motion", 0, 1),
    ("control.hue", "Hue shift", 0, 1),
    ("playback.speed", "Speed", 0.1, 4),
    ("look.dimmer", "Master dimmer", 0, 1),
    ("look.brightness", "Brightness", 0, 2),
    ("look.contrast", "Contrast", 0, 2),
    ("look.saturation", "Saturation", 0, 3),
    ("look.hue", "Hue rotate", -180, 180),
    ("look.blur", "Soften", 0, 12),
    ("audio.gain", "Audio sensitivity", 0, 4),
    ("perf.crossfader", "A/B crossfader", 0, 1),
    ("strobe.rate", "Strobe rate", 0.5, 20),
    ("strobe.duty", "Strobe length", 0.05, 0.9),
]
CONTROL_RANGES = {c[0]: (c[2], c[3]) for c in CONTROLS}


def _schema(properties, required=()):
    return {"type": "object", "properties": properties, "required": list(required), "additionalProperties": False}


TOOLS = [
    {
        "name": "get_show_state",
        "title": "Get show state",
        "description": "Read what Prism Stage is doing now: show name, live scene, current cue, cue names, "
        "tempo, dimmer, macros and the scene grid (scene ids usable with load_scene). "
        "Also says whether a studio tab is open to act on commands.",
        "inputSchema": _schema({}),
        "annotations": {"readOnlyHint": True},
    },
    {
        "name": "go_to_cue",
        "title": "Take a cue",
        "description": "Take a cue from the cue list by its number, counting from 1, with its crossfade.",
        "inputSchema": _schema({"cue": {"type": "integer", "minimum": 1, "maximum": 10000}}, ["cue"]),
    },
    {
        "name": "run_action",
        "title": "Run a studio action",
        "description": "Press a studio button: playback (togglePlay, freeze), blackout and fades, cue and scene "
        "stepping, speed and dimmer nudges, tap tempo, autopilot, strobe, the A/B crossfade (xfadeAuto, swapAB), "
        "text overlay lines, resetting master effects, saving a still or starting and stopping a recording.",
        "inputSchema": _schema({"action": {"type": "string", "enum": ACTIONS}}, ["action"]),
    },
    {
        "name": "set_control",
        "title": "Set a control",
        "description": "Set a live control. By default value runs from 0 to 1 across the control's range; "
        "set units to 'native' to give the control's own units. Ranges: "
        + "; ".join("%s (%s) %g to %g" % c for c in CONTROLS) + ".",
        "inputSchema": _schema(
            {
                "control": {"type": "string", "enum": [c[0] for c in CONTROLS]},
                "value": {"type": "number"},
                "units": {"type": "string", "enum": ["normalized", "native"], "default": "normalized"},
            },
            ["control", "value"],
        ),
    },
    {
        "name": "set_macro",
        "title": "Set a macro",
        "description": "Move one of the eight performance macro faders, numbered 1 to 8, to a position from 0 to 1.",
        "inputSchema": _schema(
            {"macro": {"type": "integer", "minimum": 1, "maximum": 8}, "value": {"type": "number", "minimum": 0, "maximum": 1}},
            ["macro", "value"],
        ),
    },
    {
        "name": "load_scene",
        "title": "Load a scene",
        "description": "Make a scene from the library live, by the id get_show_state lists for it.",
        "inputSchema": _schema({"scene_id": {"type": "string", "minLength": 1, "maxLength": 200}}, ["scene_id"]),
    },
    {
        "name": "show_text",
        "title": "Show text",
        "description": "Show a line on the text overlay, up to 400 characters. An empty string hides the overlay.",
        "inputSchema": _schema({"text": {"type": "string", "maxLength": 400}}, ["text"]),
    },
    {
        "name": "set_tempo",
        "title": "Set the tempo",
        "description": "Set the show tempo in beats per minute, from 20 to 300.",
        "inputSchema": _schema({"bpm": {"type": "number", "minimum": 20, "maximum": 300}}, ["bpm"]),
    },
]


class ToolError(Exception):
    pass


class Studio:
    def __init__(self, base):
        self.base = base.rstrip("/") + "/"

    def _call(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header("X-Prism-Bridge", "1")
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as res:
                return json.loads(res.read() or b"null")
        except urllib.error.HTTPError as e:
            if e.code == 400:
                raise ToolError("Prism Stage rejected the command.")
            if e.code in (403, 404):
                raise ToolError(
                    "Prism Stage at %s refused the request (HTTP %d). Start it with python launch.py, "
                    "not in Docker or with --web-only, and use a 127.0.0.1 or localhost PRISM_URL." % (self.base, e.code)
                )
            raise ToolError("Prism Stage answered HTTP %d." % e.code)
        except (urllib.error.URLError, OSError) as e:
            raise ToolError("Prism Stage is not running at %s (%s). Start it with python launch.py." % (self.base, getattr(e, "reason", e)))

    def connected(self):
        info = self._call("GET", "api/info")
        return bool(isinstance(info, dict) and info.get("studioConnected"))

    def state(self):
        return {"studioConnected": self.connected(), "state": self._call("GET", "api/state")}

    def send(self, command):
        self._call("POST", "api/command", command)
        if not self.connected():
            return "Sent, but no studio tab is open, so nothing will happen until one is. Open the studio in a browser."
        return "Done."


def _number(args, key, lo=None, hi=None):
    v = args.get(key)
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v:
        raise ToolError("%s must be a number." % key)
    if (lo is not None and v < lo) or (hi is not None and v > hi):
        raise ToolError("%s must be between %g and %g." % (key, lo, hi))
    return v


def _integer(args, key, lo, hi):
    v = args.get(key)
    if isinstance(v, bool) or not isinstance(v, int) or not lo <= v <= hi:
        raise ToolError("%s must be a whole number from %d to %d." % (key, lo, hi))
    return v


def run_tool(studio, name, args):
    if not isinstance(args, dict):
        raise ToolError("Arguments must be an object.")
    if name == "get_show_state":
        return json.dumps(studio.state(), indent=1)
    if name == "go_to_cue":
        return studio.send({"type": "cue", "index": _integer(args, "cue", 1, 10000) - 1})
    if name == "run_action":
        if args.get("action") not in ACTIONS:
            raise ToolError("action must be one of: " + ", ".join(ACTIONS) + ".")
        return studio.send({"type": "action", "id": args["action"]})
    if name == "set_control":
        control = args.get("control")
        if control not in CONTROL_RANGES:
            raise ToolError("control must be one of: " + ", ".join(CONTROL_RANGES) + ".")
        units = args.get("units", "normalized")
        if units not in ("normalized", "native"):
            raise ToolError("units must be normalized or native.")
        lo, hi = (0, 1) if units == "normalized" else CONTROL_RANGES[control]
        value = _number(args, "value", lo, hi)
        return studio.send({"type": "set", "target": control, "value": value, "normalized": units == "normalized"})
    if name == "set_macro":
        macro = _integer(args, "macro", 1, 8)
        return studio.send({"type": "macro", "index": macro - 1, "value": _number(args, "value", 0, 1)})
    if name == "load_scene":
        scene = args.get("scene_id")
        if not isinstance(scene, str) or not 0 < len(scene) <= 200:
            raise ToolError("scene_id must be a scene id from get_show_state.")
        return studio.send({"type": "scene", "id": scene})
    if name == "show_text":
        text = args.get("text")
        if not isinstance(text, str) or len(text) > 400:
            raise ToolError("text must be a string of up to 400 characters.")
        return studio.send({"type": "text", "text": text})
    if name == "set_tempo":
        return studio.send({"type": "tempo", "bpm": _number(args, "bpm", 20, 300)})
    raise KeyError(name)


def handle(studio, message):
    """Return the response for one JSON-RPC message, or None for a notification."""
    if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid request"}}
    method, mid = message.get("method"), message.get("id")
    if "id" not in message:
        return None
    params = message.get("params") or {}

    def ok(result):
        return {"jsonrpc": "2.0", "id": mid, "result": result}

    if method == "initialize":
        asked = params.get("protocolVersion") if isinstance(params, dict) else None
        return ok({
            "protocolVersion": asked if asked in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0],
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": SERVER_INFO,
            "instructions": "Controls a running Prism Stage show. Call get_show_state first to see the cues and scenes.",
        })
    if method == "ping":
        return ok({})
    if method == "tools/list":
        return ok({"tools": TOOLS})
    if method == "tools/call":
        name = params.get("name") if isinstance(params, dict) else None
        try:
            text = run_tool(studio, name, params.get("arguments") or {})
            return ok({"content": [{"type": "text", "text": text}], "isError": False})
        except ToolError as e:
            return ok({"content": [{"type": "text", "text": str(e)}], "isError": True})
        except KeyError:
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32602, "message": "Unknown tool: %s" % name}}
    return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "Method not found: %s" % method}}


def main():
    studio = Studio(os.environ.get("PRISM_URL", "http://127.0.0.1:4863/"))
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except ValueError:
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        else:
            reply = handle(studio, message)
        if reply is not None:
            sys.stdout.write(json.dumps(reply) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
