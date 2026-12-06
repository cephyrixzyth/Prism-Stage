#!/usr/bin/env python3
"""Serve Prism Stage and open its local studio. Standard library only."""
import argparse
import functools
import http.server
import pathlib
import sys
import threading
import urllib.parse
import urllib.request
import webbrowser

from bridge import Hub, StudioApi

ROOT = pathlib.Path(__file__).resolve().parent

# Only runtime assets are served. Everything else under the checkout (.git,
# tests, tools, the launcher, archived history, ignored or untracked files) is
# refused, so a page on another origin probing loopback learns nothing more.
RUNTIME_SUFFIXES = frozenset((".html",".js",".mjs",".css",".json",".webp",".svg",".png",".jpg",".jpeg",".ttf",".woff",".woff2",".zip"))
RUNTIME_DIRS = {
    # directory: (suffixes allowed, whether subfolders are served)
    "docs": (frozenset((".md",".webp",".png",".jpg",".jpeg",".svg")), False),
    "evidence": (frozenset((".webp",".png",".jpg",".jpeg",".svg",".json")), False),
    "examples": (frozenset((".json",".milk",".milk2",".flame",".png",".webp",".jpg",".jpeg")), True),
    "fonts": (frozenset((".ttf",".woff",".woff2")), False),
    "preset-thumbs": (frozenset((".webp",)), False),
    "thumbs": (frozenset((".webp",)), False),
    "vendor": (frozenset((".js",)), False),
}
# Person detection for camera effects: the MediaPipe runtime and its two models.
RUNTIME_FILES = frozenset((
    "vendor/mediapipe/vision_bundle.mjs",
    "vendor/mediapipe/vision_wasm_internal.js",
    "vendor/mediapipe/vision_wasm_internal.wasm",
    "vendor/mediapipe/selfie_segmenter.tflite",
    "vendor/mediapipe/pose_landmarker_lite.task",
))

def runtime_asset(url_path):
    """Return the served file for a request path, or None when it is not a runtime asset."""
    path = urllib.parse.unquote(urllib.parse.urlsplit(url_path).path)
    if "\\" in path or "\0" in path:
        return None
    parts = [p for p in path.split("/") if p]
    if not parts:
        parts = ["index.html"]
    if any(p.startswith(".") for p in parts):
        return None
    suffix = pathlib.PurePosixPath(parts[-1]).suffix.lower()
    if "/".join(parts) in RUNTIME_FILES:
        pass
    elif len(parts) == 1:
        if suffix not in RUNTIME_SUFFIXES:
            return None
    else:
        rule = RUNTIME_DIRS.get(parts[0])
        if rule is None or suffix not in rule[0] or (len(parts) > 2 and not rule[1]):
            return None
    target = ROOT.joinpath(*parts)
    try:
        resolved = target.resolve(strict=True)
    except (OSError, RuntimeError):
        return None
    if not resolved.is_file() or not resolved.is_relative_to(ROOT):
        return None
    return resolved

class WebHandler(http.server.SimpleHTTPRequestHandler):
    server_version = "PrismStage/1"
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js":"text/javascript", ".mjs":"text/javascript", ".webp":"image/webp", ".wasm":"application/wasm", ".tflite":"application/octet-stream", ".task":"application/octet-stream"}
    def send_head(self):
        if runtime_asset(self.path) is None:
            self.send_error(404, "Not found")
            return None
        return super().send_head()
    def list_directory(self, path):
        self.send_error(404, "Not found")
        return None
    def end_headers(self):
        self.send_header("Cache-Control","no-cache")
        super().end_headers()
    def log_message(self, fmt, *args):
        if args and str(args[1] if len(args)>1 else "")[:1] in ("4","5"):
            super().log_message(fmt,*args)

class StudioHandler(StudioApi, WebHandler):
    def do_GET(self):
        if not self.handle_api("GET"):
            super().do_GET()
    def do_POST(self):
        if not self.handle_api("POST"):
            self.send_error(404, "Not found")

class LocalServer(http.server.ThreadingHTTPServer):
    daemon_threads = True

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port",type=int,default=4863)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--web-only", action="store_true", help="Serve the browser studio without the hardware bridge.")
    parser.add_argument("--host", default="127.0.0.1")
    args=parser.parse_args()
    if not args.web_only and args.host != "127.0.0.1":
        parser.error("A non-loopback bind requires --web-only.")
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    url=f"http://{args.host}:{args.port}/"
    handler=functools.partial(WebHandler if args.web_only else StudioHandler,directory=str(ROOT))
    try:
        server=LocalServer((args.host,args.port),handler)
    except OSError as exc:
        if args.web_only:
            print(f"Cannot serve {url} ({exc}).", file=sys.stderr)
            return 1
        try:
            with urllib.request.urlopen(url,timeout=1) as response:
                own = response.headers.get("Server","").startswith("PrismStage/1 ")
        except (OSError,ValueError):
            own = False
        if own:
            if not args.no_browser: webbrowser.open(url)
            print("Prism Stage is already running at "+url)
            return 0
        print(f"Cannot serve {url} ({exc}). Choose another port using --port.",file=sys.stderr)
        return 1
    hub = None if args.web_only else Hub(args.port)
    if hub is not None:
        StudioApi.hub = hub
    if not args.no_browser and not args.web_only:
        threading.Timer(.25,lambda:webbrowser.open(url)).start()
    print("Prism Stage is ready at "+url+"  |  Ctrl+C stops the server.",flush=True)
    try:
        with server: server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if hub is not None:
            hub.close()
    return 0

if __name__=="__main__":
    sys.exit(main())
