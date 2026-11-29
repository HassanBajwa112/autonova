#!/usr/bin/env python3
"""
AutoNova fraud-detection service (the "AI Module" of SRS use case 4.1.1).

A small HTTP service the API calls for every transaction:

    POST /score   {"kind": "transfer_requested", "features": {...}, "history": [{...}, ...]}
               -> {"score": 0.82, "level": "high", "flagged": true, "reasons": [...], "engine": "isolation-forest"}
    GET  /health  -> {"ok": true}

Only the Python standard library is needed. Run it with:  python3 fraud-service/server.py --port 8001
"""

from __future__ import annotations

import argparse
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from model import FEATURES, score_event

MAX_BODY = 512 * 1024


class Handler(BaseHTTPRequestHandler):
    server_version = "AutoNovaFraud/1.0"

    def _send(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802 (http.server naming)
        if self.path == "/health":
            self._send(200, {"ok": True, "features": FEATURES})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/score":
            return self._send(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self._send(400, {"error": "body missing or too large"})
        try:
            request = json.loads(self.rfile.read(length))
            kind = str(request["kind"])
            features = request["features"]
            history = request.get("history", [])
            if not isinstance(features, dict) or not isinstance(history, list):
                raise ValueError("features must be an object and history a list")
            result = score_event(kind, features, history)
        except (KeyError, ValueError, TypeError) as error:
            return self._send(400, {"error": f"invalid request: {error}"})
        self._send(200, result.to_dict())

    def log_message(self, fmt: str, *args) -> None:  # quiet by default; the API logs outcomes
        if "--verbose" in sys.argv:
            super().log_message(fmt, *args)


def main() -> None:
    parser = argparse.ArgumentParser(description="AutoNova fraud-detection service")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"fraud service listening on http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
