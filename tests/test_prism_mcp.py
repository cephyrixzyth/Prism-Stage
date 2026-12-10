"""prism_mcp.py: the MCP handshake, tool calls forwarded to a stand-in control bridge, and errors."""

import json
import os
import pathlib
import subprocess
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parent.parent
SERVER = ROOT / "prism_mcp.py"


class FakeBridge(BaseHTTPRequestHandler):
    commands = []
    connected = True

    def log_message(self, *args):
        pass

    def reply(self, body, status=200):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/api/info":
            self.reply({"bridge": 1, "studioConnected": FakeBridge.connected, "pin": "123456"})
        elif self.path == "/api/state":
            self.reply({"show": "Rehearsal", "cue": 2, "cues": ["Open", "Verse", "Drop"]})
        else:
            self.reply({}, 404)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path != "/api/command" or self.headers.get("X-Prism-Bridge") != "1":
            return self.reply({}, 403)
        FakeBridge.commands.append(body)
        self.reply({"ok": True})


class McpSession:
    def __init__(self, url):
        env = dict(os.environ, PRISM_URL=url)
        self.proc = subprocess.Popen(
            [sys.executable, "-I", str(SERVER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env
        )
        self.next_id = 0

    def call(self, method, params=None):
        self.next_id += 1
        self.send({"jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params or {}})
        reply = json.loads(self.proc.stdout.readline())
        return reply

    def send(self, message):
        self.proc.stdin.write(json.dumps(message) + "\n")
        self.proc.stdin.flush()

    def tool(self, name, arguments):
        result = self.call("tools/call", {"name": name, "arguments": arguments})["result"]
        return result["isError"], result["content"][0]["text"]

    def close(self):
        self.proc.stdin.close()
        self.proc.wait(timeout=5)
        self.proc.stdout.close()


class PrismMcpTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), FakeBridge)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.url = "http://127.0.0.1:%d/" % cls.httpd.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        FakeBridge.commands = []
        FakeBridge.connected = True
        self.mcp = McpSession(self.url)

    def tearDown(self):
        self.mcp.close()

    def test_handshake_and_tool_list(self):
        init = self.mcp.call("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
        self.assertEqual(init["result"]["protocolVersion"], "2025-06-18")
        self.assertIn("tools", init["result"]["capabilities"])
        self.mcp.send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        self.assertEqual(self.mcp.call("ping")["result"], {})
        unknown = self.mcp.call("initialize", {"protocolVersion": "1999-01-01"})
        self.assertEqual(unknown["result"]["protocolVersion"], "2025-11-25")
        names = [t["name"] for t in self.mcp.call("tools/list")["result"]["tools"]]
        self.assertEqual(names, ["get_show_state", "go_to_cue", "run_action", "set_control", "set_macro", "load_scene", "show_text", "set_tempo"])
        self.assertEqual(self.mcp.call("nope")["error"]["code"], -32601)

    def test_tools_send_bridge_commands(self):
        calls = [
            ("go_to_cue", {"cue": 3}, {"type": "cue", "index": 2}),
            ("run_action", {"action": "blackout"}, {"type": "action", "id": "blackout"}),
            ("set_control", {"control": "look.dimmer", "value": 0.4}, {"type": "set", "target": "look.dimmer", "value": 0.4, "normalized": True}),
            ("set_control", {"control": "look.hue", "value": -90, "units": "native"}, {"type": "set", "target": "look.hue", "value": -90, "normalized": False}),
            ("set_macro", {"macro": 8, "value": 1}, {"type": "macro", "index": 7, "value": 1}),
            ("load_scene", {"scene_id": "tidal-knot"}, {"type": "scene", "id": "tidal-knot"}),
            ("show_text", {"text": ""}, {"type": "text", "text": ""}),
            ("set_tempo", {"bpm": 128}, {"type": "tempo", "bpm": 128}),
        ]
        for name, args, expected in calls:
            error, text = self.mcp.tool(name, args)
            self.assertFalse(error, name + ": " + text)
            self.assertEqual(text, "Done.")
            self.assertEqual(FakeBridge.commands[-1], expected)
        self.assertEqual(len(FakeBridge.commands), len(calls))

    def test_state_leaves_out_the_pin(self):
        error, text = self.mcp.tool("get_show_state", {})
        self.assertFalse(error)
        state = json.loads(text)
        self.assertTrue(state["studioConnected"])
        self.assertEqual(state["state"]["cues"][2], "Drop")
        self.assertNotIn("123456", text)

    def test_bad_arguments_send_nothing(self):
        for name, args in [
            ("go_to_cue", {"cue": 0}),
            ("go_to_cue", {"cue": True}),
            ("run_action", {"action": "settings"}),
            ("set_control", {"control": "look.dimmer", "value": 2}),
            ("set_control", {"control": "look.hue", "value": 200, "units": "native"}),
            ("set_control", {"control": "fx.secret", "value": 0}),
            ("set_macro", {"macro": 9, "value": 0.5}),
            ("show_text", {"text": "x" * 401}),
            ("set_tempo", {"bpm": "fast"}),
        ]:
            error, _ = self.mcp.tool(name, args)
            self.assertTrue(error, name + " " + json.dumps(args))
        self.assertEqual(FakeBridge.commands, [])
        self.assertEqual(self.mcp.call("tools/call", {"name": "format_disk", "arguments": {}})["error"]["code"], -32602)

    def test_warns_when_no_studio_is_open(self):
        FakeBridge.connected = False
        error, text = self.mcp.tool("run_action", {"action": "tap"})
        self.assertFalse(error)
        self.assertIn("no studio tab is open", text)


class PrismMcpOfflineTest(unittest.TestCase):
    def test_reports_a_stopped_studio(self):
        mcp = McpSession("http://127.0.0.1:9/")
        try:
            error, text = mcp.tool("run_action", {"action": "blackout"})
            self.assertTrue(error)
            self.assertIn("not running", text)
        finally:
            mcp.close()


if __name__ == "__main__":
    unittest.main()
