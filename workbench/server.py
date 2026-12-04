"""Local Workbench server: static bundled page plus the public-study JSON API.

    python3 workbench/server.py --port 8767

Binds to 127.0.0.1 by default. Standard library only.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import socket
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit, unquote

import automics_bridge
from geo_backend import ApiError, Backend

ROOT = os.path.dirname(os.path.realpath(__file__))
MAX_ACTIVE_API = 8
MAX_POST_BODY = 65536
POST_READ_TIMEOUT = 10.0
POST_ROUTES = ("/api/automics/handoff", "/api/automics/export")
_HOST_RE = re.compile(r"(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]+):([0-9]{1,5})")
_LENGTH_RE = re.compile(r"[0-9]{1,6}")
_SINGLE_HEADERS = ("Host", "Content-Type", "Content-Length", "X-Workbench-Request", "Origin", "Sec-Fetch-Site")
_REFUSED_HEADERS = ("Transfer-Encoding", "Content-Encoding", "Expect")

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
}
_STATIC_RE = re.compile(r"/(?:[A-Za-z0-9_-][A-Za-z0-9_-]*\.(?:html|css)|(?:js/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.js)|(?:data/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.json))")


def resolve_static(root, url_path):
    """Map a URL path to a file under root, or None. Only the bundled page assets are served."""
    if url_path == "/":
        url_path = "/index.html"
    if not _STATIC_RE.fullmatch(url_path) or ".." in url_path:
        return None
    full = os.path.realpath(os.path.join(root, *url_path.lstrip("/").split("/")))
    top = os.path.realpath(root)
    if os.path.commonpath([full, top]) != top or not os.path.isfile(full):
        return None
    return full


class Handler(BaseHTTPRequestHandler):
    server_version = "AutomicsWorkbench"
    sys_version = ""
    protocol_version = "HTTP/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.command, urlsplit(self.path).path))

    # ---- plumbing -----------------------------------------------------
    def _send(self, status, body, ctype, head_only=False, extra=()):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for name, value in extra:
            self.send_header(name, value)
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def _json(self, status, obj, head_only=False):
        body = json.dumps(obj, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self._send(status, body, CONTENT_TYPES[".json"], head_only)

    def _error(self, status, message, code=None, head_only=False):
        self._json(status, ApiError(status, message, code).to_json(), head_only)

    def _host_ok(self):
        host = (self.headers.get("Host") or "").strip().lower()
        if host.startswith("["):
            name = host[1:].split("]", 1)[0]
        else:
            name = host.rsplit(":", 1)[0]
        return name in self.server.allowed_hosts

    def _handle(self, head_only):
        try:
            if not self._host_ok():
                return self._error(403, "Unexpected Host header.", "bad_host", head_only)
            parts = urlsplit(self.path)
            if not self.path.startswith("/"):
                return self._error(400, "Bad request path.", "bad_request", head_only)
            path = unquote(parts.path)
            if "\x00" in path or "\\" in path:
                return self._error(400, "Bad request path.", "bad_request", head_only)
            if path.startswith("/api/") or path == "/api":
                return self._api(path, parts.query, head_only)
            return self._static(path, head_only)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:  # noqa: BLE001 - last-resort guard
            sys.stderr.write("internal error: %r\n" % (exc,))
            try:
                self._error(500, "Internal server error.", "internal_error", head_only)
            except Exception:  # noqa: BLE001
                pass

    def do_GET(self):
        self._handle(False)

    def do_HEAD(self):
        self._handle(True)

    def _other(self, head_only=False):
        path = urlsplit(self.path).path
        self.send_response(405)
        self.send_header("Allow", "POST" if path in POST_ROUTES else "GET, HEAD")
        body = json.dumps({"error": "Method not allowed.", "code": "method_not_allowed"}).encode()
        self.send_header("Content-Type", CONTENT_TYPES[".json"])
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    do_PUT = do_DELETE = do_PATCH = do_OPTIONS = _other

    # ---- POST (Automics handoff and export only) ------------------------
    def do_POST(self):
        try:
            self._post()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:  # noqa: BLE001 - last-resort guard, no details to the client
            sys.stderr.write("internal error: %r\n" % (exc,))
            try:
                self._error(500, "Internal server error.", "internal_error")
            except Exception:  # noqa: BLE001
                pass

    def _expected_origin(self):
        """The exact Origin a browser sends for this server: scheme, validated host and the server's own port."""
        match = _HOST_RE.fullmatch(self.headers.get("Host") or "")
        if match is None or int(match.group(2)) != self.server.server_address[1]:
            return None
        return "http://%s:%s" % (match.group(1).lower(), match.group(2))

    def _post_length(self):
        """Run every header check before the body is read. Returns the body length, or None after replying."""
        for name in _SINGLE_HEADERS:
            if len(self.headers.get_all(name) or []) > 1:
                return self._error(400, "Header %s was given more than once." % name, "bad_request")
        for name in _REFUSED_HEADERS:
            if self.headers.get(name) is not None:
                return self._error(400, "Header %s is not accepted here." % name, "bad_request")
        media = [p.strip() for p in (self.headers.get("Content-Type") or "").split(";")]
        if media[0].lower() != "application/json" or any(p.lower() != "charset=utf-8" for p in media[1:]) or len(media) > 2:
            return self._error(415, "Send the request as application/json.", "unsupported_media_type")
        if self.headers.get("X-Workbench-Request") != "1":
            return self._error(403, "This request did not come from the Workbench page.", "forbidden_request")
        expected = self._expected_origin()
        if expected is None or self.headers.get("Origin") != expected:
            return self._error(403, "This request did not come from the Workbench page.", "bad_origin")
        site = self.headers.get("Sec-Fetch-Site")
        if site is not None and site != "same-origin":
            return self._error(403, "This request did not come from the Workbench page.", "bad_origin")
        raw = self.headers.get("Content-Length")
        if raw is None:
            return self._error(411, "Content-Length is required.", "length_required")
        if not _LENGTH_RE.fullmatch(raw):
            return self._error(400, "Content-Length is not valid.", "bad_request")
        length = int(raw)
        if length > MAX_POST_BODY:
            return self._error(413, "The request is too large (at most %d bytes)." % MAX_POST_BODY, "request_too_large")
        if length == 0:
            return self._error(400, "The request body is empty.", "bad_request")
        return length

    def _post_json(self, length):
        try:
            self.connection.settimeout(POST_READ_TIMEOUT)
            body = self.rfile.read(length)
        except (socket.timeout, TimeoutError):
            return self._error(408, "The request body did not arrive in time.", "request_timeout")
        except OSError:
            return None
        if len(body) != length:
            return self._error(400, "The request body is shorter than Content-Length.", "bad_request")

        def pairs(items):
            keys = [k for k, _ in items]
            if len(set(keys)) != len(keys):
                raise ValueError("duplicate key")
            return dict(items)

        def constant(_name):
            raise ValueError("non-finite number")

        try:
            return {"obj": json.loads(body.decode("utf-8"), object_pairs_hook=pairs, parse_constant=constant)}
        except (ValueError, RecursionError):
            return self._error(400, "The request body is not valid JSON.", "bad_request")

    def _post(self):
        if not self._host_ok():
            return self._error(403, "Unexpected Host header.", "bad_host")
        parts = urlsplit(self.path)
        if not self.path.startswith("/"):
            return self._error(400, "Bad request path.", "bad_request")
        if parts.path not in POST_ROUTES:
            if unquote(parts.path).startswith("/api/automics"):
                return self._error(404, "Unknown API route.", "not_found")
            return self._other()
        if parts.query or parts.fragment:
            return self._error(400, "This route takes no query parameters.", "bad_request")
        length = self._post_length()
        if length is None:
            return
        parsed = self._post_json(length)
        if parsed is None:
            return
        try:
            req = automics_bridge.parse_request(parsed["obj"])
        except ApiError as exc:
            return self._json(exc.status, exc.to_json())
        if not self.server.slots.acquire(blocking=False):
            return self._error(503, "The server is busy. Try again in a moment.", "busy")
        try:
            bridge = self.server.bridge
            bridge.ensure_ready()
            comparison = self.server.backend.compare(req["accession"], req["gene"], req["probe"], req["a"], req["b"],
                                                     req["design"])
            self._check_selection(req, comparison)
            if parts.path == POST_ROUTES[0]:
                result, data = bridge.handoff(comparison, req), None
            else:
                data, filename = bridge.export(comparison, req)
        except ApiError as exc:
            return self._json(exc.status, exc.to_json())
        finally:
            self.server.slots.release()
        if data is None:
            return self._json(200, result)
        self._send(200, data, "application/zip",
                   extra=[("Content-Disposition", 'attachment; filename="%s"' % filename)])

    @staticmethod
    def _check_selection(req, comparison):
        """The reply must name exactly what was asked for. A changed data file is a stale comparison."""
        same = (comparison["accession"].upper() == req["accession"].upper()
                and comparison["gene"].casefold() == req["gene"].casefold()
                and (req["probe"] is None or comparison["probe"] == req["probe"])
                and comparison["a"]["id"] == req["a"] and comparison["b"]["id"] == req["b"]
                and comparison["design"] == req["design"])
        if not same:
            raise ApiError(500, "Internal server error.", "internal_error")
        if req["sha256"] is not None and req["sha256"] != comparison["sha256"]:
            raise ApiError(409, "The study data changed since this comparison was shown. Run the comparison again.",
                           "stale_comparison")

    # ---- static -------------------------------------------------------
    def _static(self, path, head_only):
        full = resolve_static(self.server.root, path)
        if full is None:
            return self._error(404, "Not found.", "not_found", head_only)
        with open(full, "rb") as fh:
            body = fh.read()
        self._send(200, body, CONTENT_TYPES[os.path.splitext(full)[1]], head_only)

    # ---- API ----------------------------------------------------------
    def _api(self, path, query, head_only):
        routes = {
            "/api/studies": (("q", "organism"), lambda b, p: b.search(p.get("q"), p.get("organism"))),
            "/api/study": (("accession",), lambda b, p: b.study(p.get("accession"))),
            "/api/probes": (("accession", "gene"), lambda b, p: b.probes(p.get("accession"), p.get("gene"))),
            "/api/compare": (("accession", "gene", "probe", "a", "b", "design"),
                             lambda b, p: b.compare(p.get("accession"), p.get("gene"), p.get("probe"), p.get("a"), p.get("b"),
                                                    p.get("design"))),
        }
        route = routes.get(path)
        if path in POST_ROUTES:
            return self._other(head_only)
        if route is None:
            return self._error(404, "Unknown API route.", "not_found", head_only)
        allowed, fn = route
        try:
            raw = parse_qs(query, keep_blank_values=True, max_num_fields=20)
        except ValueError:
            return self._error(400, "Too many query parameters.", "bad_request", head_only)
        params = {}
        for key, values in raw.items():
            if key not in allowed:
                return self._error(400, "Unknown parameter: %s." % key[:40], "bad_parameter", head_only)
            if len(values) != 1:
                return self._error(400, "Parameter %s was given more than once." % key, "bad_parameter", head_only)
            params[key] = values[0]
        if not self.server.slots.acquire(blocking=False):
            return self._error(503, "The server is busy. Try again in a moment.", "busy", head_only)
        try:
            result = fn(self.server.backend, params)
        except ApiError as exc:
            return self._json(exc.status, exc.to_json(), head_only)
        finally:
            self.server.slots.release()
        self._json(200, result, head_only)


class WorkbenchServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 16


def make_server(host="127.0.0.1", port=8767, backend=None, root=ROOT, bridge=None):
    srv = WorkbenchServer((host, port), Handler)
    srv.backend = backend or Backend()
    srv.bridge = bridge or automics_bridge.Bridge()
    srv.root = root
    srv.slots = threading.BoundedSemaphore(MAX_ACTIVE_API)
    srv.allowed_hosts = {"127.0.0.1", "localhost", "::1", host.lower()}
    return srv


def main(argv=None):
    ap = argparse.ArgumentParser(description="Automics Workbench local server")
    ap.add_argument("--host", default="127.0.0.1", help="bind address (default 127.0.0.1)")
    ap.add_argument("--port", type=int, default=8767)
    args = ap.parse_args(argv)
    srv = make_server(args.host, args.port)
    print("Automics Workbench at http://%s:%d/ (Ctrl+C to stop)" % (args.host, srv.server_address[1]))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
