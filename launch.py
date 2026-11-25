#!/usr/bin/env python3
"""Serve Prism Stage and open its local studio. Standard library only."""
import argparse
import functools
import http.server
import pathlib
import sys
import threading
import urllib.request
import webbrowser

ROOT = pathlib.Path(__file__).resolve().parent

class StudioHandler(http.server.SimpleHTTPRequestHandler):
    server_version = "PrismStage/1"
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js":"text/javascript", ".mjs":"text/javascript", ".webp":"image/webp"}
    def end_headers(self):
        self.send_header("Cache-Control","no-cache")
        super().end_headers()
    def log_message(self, fmt, *args):
        if args and str(args[1] if len(args)>1 else "")[:1] in ("4","5"):
            super().log_message(fmt,*args)

class LocalServer(http.server.ThreadingHTTPServer):
    daemon_threads = True

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port",type=int,default=4863)
    parser.add_argument("--no-browser", action="store_true")
    args=parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    url=f"http://127.0.0.1:{args.port}/"
    handler=functools.partial(StudioHandler,directory=str(ROOT))
    try:
        server=LocalServer(("127.0.0.1",args.port),handler)
    except OSError as exc:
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
    if not args.no_browser:
        threading.Timer(.25,lambda:webbrowser.open(url)).start()
    print("Prism Stage is ready at "+url+"  |  Ctrl+C stops the server.",flush=True)
    try:
        with server: server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0

if __name__=="__main__":
    sys.exit(main())
