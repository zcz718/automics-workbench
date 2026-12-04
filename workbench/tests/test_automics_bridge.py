"""Offline tests for the Automics handoff bridge and its two POST endpoints.

Run from the repository root:
    python3 -m unittest discover -s workbench/tests -p "test_*.py" -v

ALL FIXTURES ARE SYNTHETIC (GDS9001, GENEA, P1 ... come from test_server.FakeTransport). No test reaches a
public service. The server listens on an ephemeral loopback port. Tests that need the real installed
Automics 0.4.0 wheel are skipped only when that wheel is genuinely absent. The guard, zip-safety and
missing-wheel tests always run.
"""
import hashlib
import http.client
import io
import json
import os
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import warnings
import zipfile
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
WORKBENCH = os.path.dirname(HERE)
for _p in (WORKBENCH, HERE):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import automics_bridge as ab  # noqa: E402
import geo_backend as gb  # noqa: E402
import server as srv  # noqa: E402
from test_server import FakeTransport, gz, soft_text  # noqa: E402

GOOD = {"accession": "GDS9001", "gene": "GENEA", "probe": "P1", "a": "GDS9001_1", "b": "GDS9001_2",
        "design": "unpaired"}
HANDOFF = "/api/automics/handoff"
EXPORT = "/api/automics/export"


def wheel_problem():
    """None when the pinned wheel is installed and usable, else the reason it is not."""
    try:
        ab.engine_ready()
    except gb.ApiError as exc:
        return exc.code
    return None


class StubBridge:
    """Stands in for Bridge in guard tests, so they run without the wheel."""

    def __init__(self):
        self.calls = []

    def ensure_ready(self):
        self.calls.append("ready")

    def handoff(self, comparison, req):
        self.calls.append(("handoff", comparison["gene"], req["accession"]))
        return {"schema": "stub", "gene": comparison["gene"]}

    def export(self, comparison, req):
        self.calls.append(("export", comparison["gene"], req["accession"]))
        return b"PK-stub", ab.ZIP_NAME


class ServerCase(unittest.TestCase):
    """Starts the real Handler on an ephemeral loopback port with a FakeTransport backend."""

    def start(self, bridge, transport=None):
        self.transport = transport or FakeTransport()
        self.backend = gb.Backend(transport=self.transport, clock=lambda: 1_000_000.0)
        self.bridge = bridge
        self.server = srv.make_server("127.0.0.1", 0, self.backend, bridge=bridge)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self._stop)

    def _stop(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(5)

    def origin(self, host="127.0.0.1"):
        return "http://%s:%d" % (host, self.port)

    def post(self, path, body=None, raw=None, headers=None, send_body=True):
        """POST with good defaults. A header value of None drops that header. send_body=False sends the headers
        only (used when the server must answer before it reads anything)."""
        data = raw if raw is not None else json.dumps(GOOD if body is None else body).encode("utf-8")
        h = {"Host": "127.0.0.1:%d" % self.port, "Content-Type": "application/json",
             "Content-Length": str(len(data)), "X-Workbench-Request": "1", "Origin": self.origin()}
        h.update(headers or {})
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.putrequest("POST", path, skip_host=True, skip_accept_encoding=True)
            for name, value in h.items():
                if value is not None:
                    conn.putheader(name, value)
            conn.endheaders(data if send_body else None)
            resp = conn.getresponse()
            return resp.status, dict(resp.getheaders()), resp.read()
        finally:
            conn.close()

    def raw_request(self, method, path):
        """Raw socket request, so a HEAD response body is visible. Returns (status, headers, body)."""
        sock = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        try:
            sock.sendall(("%s %s HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nConnection: close\r\n\r\n"
                          % (method, path, self.port)).encode("ascii"))
            chunks = []
            while True:
                chunk = sock.recv(65536)
                if not chunk:
                    break
                chunks.append(chunk)
        finally:
            sock.close()
        head, _, body = b"".join(chunks).partition(b"\r\n\r\n")
        lines = head.decode("iso-8859-1").split("\r\n")
        headers = {}
        for line in lines[1:]:
            name, _, value = line.partition(":")
            headers[name.strip().lower()] = value.strip()
        return int(lines[0].split()[1]), headers, body

    def get_json(self, path):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.putrequest("GET", path, skip_host=True)
            conn.putheader("Host", "127.0.0.1:%d" % self.port)
            conn.endheaders()
            resp = conn.getresponse()
            return resp.status, json.loads(resp.read())
        finally:
            conn.close()


class MethodTests(ServerCase):
    def setUp(self):
        self.start(StubBridge())

    def test_get_and_options_on_post_routes_are_405_without_cors(self):
        for path in (HANDOFF, EXPORT):
            for method in ("GET", "OPTIONS"):
                status, headers, body = self.raw_request(method, path)
                self.assertEqual(status, 405, (method, path))
                self.assertEqual(headers["allow"], "POST")
                self.assertEqual(json.loads(body)["code"], "method_not_allowed")
                self.assertFalse([h for h in headers if h.startswith("access-control-")], (method, path))
        self.assertEqual(self.bridge.calls, [])

    def test_head_on_post_routes_is_405_with_no_body_and_no_cors(self):
        for path in (HANDOFF, EXPORT):
            status, headers, body = self.raw_request("HEAD", path)
            self.assertEqual(status, 405, path)
            self.assertEqual(headers["allow"], "POST")
            self.assertEqual(body, b"", path)
            self.assertFalse([h for h in headers if h.startswith("access-control-")], path)

    def test_discovery_endpoints_refuse_post(self):
        for path in ("/api/studies?q=cancer", "/api/study", "/api/probes", "/api/compare", "/index.html"):
            status, headers, body = self.post(path, raw=b"", headers={"Content-Length": "0"})
            self.assertEqual(status, 405, path)
            self.assertEqual(headers["Allow"], "GET, HEAD")
            self.assertEqual(json.loads(body)["code"], "method_not_allowed")
        self.assertEqual(self.bridge.calls, [])

    def test_unknown_automics_route_and_query_string(self):
        self.assertEqual(self.post("/api/automics/other", send_body=False)[0], 404)
        status, _, body = self.post(HANDOFF + "?x=1", send_body=False)
        self.assertEqual((status, json.loads(body)["code"]), (400, "bad_request"))


class HeaderGuardTests(ServerCase):
    def setUp(self):
        self.start(StubBridge())

    def refused(self, status, code, headers=None, path=HANDOFF):
        got, _, body = self.post(path, headers=headers, send_body=False)
        self.assertEqual((got, json.loads(body)["code"]), (status, code), headers)
        self.assertEqual(self.bridge.calls, [], headers)

    def test_wrong_or_missing_origin(self):
        for path in (HANDOFF, EXPORT):
            self.refused(403, "bad_origin", {"Origin": None}, path)
            for origin in ("http://evil.example", "http://127.0.0.1:1", "null", "https://127.0.0.1:%d" % self.port,
                           self.origin() + "/", self.origin("localhost"), ""):
                self.refused(403, "bad_origin", {"Origin": origin}, path)

    def test_cross_site_fetch_metadata(self):
        for site in ("cross-site", "same-site", "none", ""):
            self.refused(403, "bad_origin", {"Sec-Fetch-Site": site})

    def test_missing_custom_header(self):
        self.refused(403, "forbidden_request", {"X-Workbench-Request": None})
        self.refused(403, "forbidden_request", {"X-Workbench-Request": "0"})
        self.refused(403, "forbidden_request", {"X-Workbench-Request": "true"})

    def test_wrong_media_type(self):
        for ctype in (None, "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x",
                      "application/json; charset=latin-1", "application/json; boundary=x",
                      "application/json; charset=utf-8; x=1", "application/jsonx"):
            self.refused(415, "unsupported_media_type", {"Content-Type": ctype})

    def test_bad_host_is_refused(self):
        self.refused(403, "bad_host", {"Host": "evil.example:%d" % self.port})

    def test_content_length_rules(self):
        self.refused(411, "length_required", {"Content-Length": None})
        self.refused(400, "bad_request", {"Content-Length": "abc"})
        self.refused(400, "bad_request", {"Content-Length": "-1"})
        self.refused(400, "bad_request", {"Content-Length": "1234567"})
        self.refused(400, "bad_request", {"Content-Length": "0"})

    def test_oversize_body_gets_413_without_a_body_being_read(self):
        # No body is sent. A server that tried to read 65537 bytes would wait until the client timed out.
        for length in (srv.MAX_POST_BODY + 1, 999999):
            self.refused(413, "request_too_large", {"Content-Length": str(length)})
        self.refused(413, "request_too_large", {"Content-Length": str(srv.MAX_POST_BODY + 1)}, EXPORT)

    def test_transfer_encoding_and_expect_are_refused(self):
        self.refused(400, "bad_request", {"Transfer-Encoding": "chunked"})
        self.refused(400, "bad_request", {"Expect": "100-continue"})


class BodyAndSuccessTests(ServerCase):
    def setUp(self):
        self.start(StubBridge())

    def test_malformed_bodies_are_400(self):
        bad = (b"{not json", b"", b"[]", b'"text"', b"null", b'{"accession":"GDS9001","accession":"GDS9002"}',
               b'{"accession": NaN}', b"\xff\xfe\x00", b'{"extra": 1}',
               json.dumps(dict(GOOD, gene=5)).encode(), json.dumps(dict(GOOD, design="both")).encode(),
               json.dumps(dict(GOOD, grill={"organism": "alien"})).encode())
        for raw in bad:
            if raw == b"":
                continue    # an empty body is a Content-Length of 0, covered in HeaderGuardTests
            for path in (HANDOFF, EXPORT):
                status, _, body = self.post(path, raw=raw)
                self.assertEqual((status, json.loads(body)["code"]), (400, "bad_request"), raw)
        self.assertEqual(self.bridge.calls, [])
        self.assertEqual(self.transport.calls, [])        # nothing was fetched for a refused body

    def test_missing_required_fields_are_400(self):
        for name in ("accession", "gene", "a", "b"):
            body = {k: v for k, v in GOOD.items() if k != name}
            self.assertEqual(self.post(HANDOFF, body)[0], 400, name)

    def test_same_origin_success_for_both_routes(self):
        status, headers, body = self.post(HANDOFF, headers={"Sec-Fetch-Site": "same-origin"})
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Type"].startswith("application/json"))
        self.assertEqual(json.loads(body), {"schema": "stub", "gene": "GENEA"})
        status, headers, body = self.post(EXPORT, headers={"Sec-Fetch-Site": "same-origin"})
        self.assertEqual((status, body), (200, b"PK-stub"))
        self.assertEqual(headers["Content-Type"], "application/zip")
        self.assertEqual(headers["Content-Disposition"], 'attachment; filename="automics-handoff.zip"')
        self.assertFalse([h for h in headers if h.lower().startswith("access-control-")])
        self.assertEqual(self.bridge.calls, ["ready", ("handoff", "GENEA", "GDS9001"),
                                             "ready", ("export", "GENEA", "GDS9001")])

    def test_success_without_fetch_metadata_and_with_localhost_and_charset(self):
        self.assertEqual(self.post(HANDOFF)[0], 200)
        self.assertEqual(self.post(HANDOFF, headers={"Content-Type": "application/json; charset=utf-8"})[0], 200)
        status, _, _ = self.post(HANDOFF, headers={"Host": "localhost:%d" % self.port, "Origin": self.origin("localhost")})
        self.assertEqual(status, 200)

    def test_comparison_comes_from_the_service_not_the_post_body(self):
        # The body carries selectors only. A client-supplied measurement is an unknown field.
        status, _, body = self.post(HANDOFF, dict(GOOD, difference=99.0))
        self.assertEqual((status, json.loads(body)["code"]), (400, "bad_request"))

    def test_wrong_source_digest_is_409_and_right_digest_passes(self):
        digest = self.backend.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")["sha256"]
        self.assertEqual(digest, hashlib.sha256(self.transport.soft["GDS9001"]).hexdigest())
        for path in (HANDOFF, EXPORT):
            status, _, body = self.post(path, dict(GOOD, sha256="0" * 64))
            self.assertEqual((status, json.loads(body)["code"]), (409, "stale_comparison"), path)
        self.assertEqual(self.bridge.calls, ["ready", "ready"])      # readiness only: nothing was built
        self.assertEqual(self.post(HANDOFF, dict(GOOD, sha256=digest))[0], 200)
        for bad in ("abc", "A" * 64, 5, "0" * 63):
            status, _, body = self.post(HANDOFF, dict(GOOD, sha256=bad))
            self.assertEqual((status, json.loads(body)["code"]), (400, "bad_request"), bad)

    def test_unknown_group_and_study_pass_through_as_service_errors(self):
        status, _, body = self.post(HANDOFF, dict(GOOD, b="nope"))
        self.assertEqual((status, json.loads(body)["code"]), (404, "group_not_found"))
        status, _, body = self.post(HANDOFF, dict(GOOD, accession="GDS9999"))
        self.assertEqual((status, json.loads(body)["code"]), (404, "study_not_found"))


class OrganismScopeTests(ServerCase):
    def setUp(self):
        self.start(StubBridge())

    def term(self):
        import urllib.parse
        url = [u for u in self.transport.calls if "esearch" in u][-1]
        return urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)["term"][0]

    def test_organism_narrows_the_query_through_an_allowlist(self):
        status, _ = self.get_json("/api/studies?q=cancer&organism=human")
        self.assertEqual(status, 200)
        self.assertEqual(self.term(), '(cancer) AND "Homo sapiens"[Organism] AND gds[Entry Type]')
        status, _ = self.get_json("/api/studies?q=cancer+tissue&organism=Mouse")
        self.assertEqual(status, 200)
        self.assertIn('"Mus musculus"[Organism]', self.term())

    def test_unknown_and_blank_organism_keep_the_search_broad(self):
        for value in ("unknown", "", "any"):
            self.get_json("/api/studies?q=cancer+%s&organism=%s" % (value or "blank", value))
            self.assertNotIn("[Organism]", self.term(), value)
        self.get_json("/api/studies?q=cancer+none")
        self.assertNotIn("[Organism]", self.term())

    def test_visitor_text_never_reaches_the_query(self):
        before = len(self.transport.calls)
        status, body = self.get_json('/api/studies?q=cancer&organism=%22x%22%5BOrganism%5D+OR+alien')
        self.assertEqual((status, body["code"]), (400, "bad_parameter"))
        self.assertEqual(len(self.transport.calls), before)
        status, body = self.get_json("/api/studies?q=cancer&organism=human&organism=mouse")
        self.assertEqual((status, body["code"]), (400, "bad_parameter"))


class EngineUnavailableTests(ServerCase):
    def unavailable_bridge(self):
        def probe():
            raise ab._unavailable()
        return ab.Bridge(engine_probe=probe)

    def test_missing_engine_is_503_and_discovery_still_works(self):
        self.start(self.unavailable_bridge())
        for path in (HANDOFF, EXPORT):
            status, _, body = self.post(path)
            data = json.loads(body)
            self.assertEqual((status, data["code"]), (503, "automics_unavailable"), path)
            self.assertIn("Study discovery and comparison still work", data["error"])
        self.assertEqual(self.get_json("/api/studies?q=cancer")[0], 200)
        self.assertEqual(self.get_json("/api/study?accession=GDS9001")[0], 200)
        status, body = self.get_json("/api/compare?accession=GDS9001&gene=GENEA&probe=P1&a=GDS9001_1&b=GDS9001_2")
        self.assertEqual((status, body["difference"]), (200, 6.0))
        self.assertEqual(self.get_json("/api/probes?accession=GDS9001&gene=GENEA")[0], 200)

    def test_unavailable_check_runs_before_any_download(self):
        self.start(self.unavailable_bridge())
        self.post(HANDOFF)
        self.assertEqual([u for u in self.transport.calls if "ftp.ncbi" in u], [])

    def fake_dist(self, version, files):
        class Dist:
            pass
        d = Dist()
        d.version = version
        d.files = files
        return d

    def test_engine_ready_refuses_missing_or_incompatible_wheel(self):
        from importlib import metadata
        cases = (
            mock.Mock(side_effect=metadata.PackageNotFoundError("automics")),
            mock.Mock(return_value=self.fake_dist("0.3.1", ["automics/__main__.py"])),
            mock.Mock(return_value=self.fake_dist("0.4.1", ["automics/__main__.py"])),
            mock.Mock(return_value=self.fake_dist("0.4.0", ["automics/cli.py"])),
            mock.Mock(return_value=self.fake_dist("0.4.0", None)),
        )
        for fake in cases:
            with mock.patch.object(ab.metadata, "distribution", fake):
                with self.assertRaises(gb.ApiError) as cm:
                    ab.engine_ready()
            self.assertEqual((cm.exception.status, cm.exception.code), (503, "automics_unavailable"))
        with mock.patch.object(ab.metadata, "distribution",
                               mock.Mock(return_value=self.fake_dist("0.4.0", ["automics\\__main__.py"]))):
            if hasattr(os, "killpg"):
                ab.engine_ready()       # a Windows-style path still names the entry point

    def test_incompatible_engine_over_http_with_the_real_bridge(self):
        self.start(ab.Bridge())
        bad = mock.Mock(return_value=self.fake_dist("0.3.1", ["automics/__main__.py"]))
        with mock.patch.object(ab.metadata, "distribution", bad):
            status, _, body = self.post(HANDOFF)
            self.assertEqual((status, json.loads(body)["code"]), (503, "automics_unavailable"))
            self.assertEqual(self.get_json("/api/studies?q=cancer")[0], 200)


def assert_safe_zip(tc, data):
    """The archive holds exactly the fixed allowlist, in order, under one relative root. Returns the ZipFile."""
    zf = zipfile.ZipFile(io.BytesIO(data))
    infos = zf.infolist()
    names = [i.filename for i in infos]
    tc.assertEqual(names, ["%s/%s" % (ab.ZIP_ROOT, p) for p in ab.PACKAGE_FILES])
    tc.assertEqual(len({n.lower() for n in names}), len(names))          # unique, also ignoring case
    for info in infos:
        name = info.filename
        tc.assertTrue(name.startswith(ab.ZIP_ROOT + "/"), name)
        tc.assertTrue(name.isascii(), name)
        tc.assertNotIn("\\", name)
        tc.assertNotIn(":", name)
        tc.assertFalse(name.startswith("/") or name.endswith("/") or info.is_dir(), name)
        tc.assertFalse([part for part in name.split("/") if part in ("", ".", "..")], name)
        mode = info.external_attr >> 16
        tc.assertTrue(stat.S_ISREG(mode), name)                          # regular file, never a link or device
        tc.assertFalse(stat.S_ISLNK(mode), name)
        tc.assertEqual(stat.S_IMODE(mode), 0o644, name)
        tc.assertEqual(info.date_time, (1980, 1, 1, 0, 0, 0), name)
        tc.assertEqual(info.compress_type, zipfile.ZIP_DEFLATED, name)
    tc.assertIsNone(zf.testzip())
    return zf


def flatten(value):
    if isinstance(value, dict):
        for v in value.values():
            yield from flatten(v)
    elif isinstance(value, list):
        for v in value:
            yield from flatten(v)
    else:
        yield value


NASTY = 'case "q" \\ \' <b>&amp;</b> </script><img src=x onerror=alert(1)> $(id) `x` {{7*7}}'


def nasty_transport():
    transport = FakeTransport()
    text = soft_text().replace("!subset_description = case", "!subset_description = " + NASTY)
    assert NASTY in text
    transport.soft["GDS9001"] = gz(text)
    return transport


@unittest.skipIf(wheel_problem() is not None, "the pinned automics 0.4.0 wheel is not installed")
class RealWheelTests(ServerCase):
    """Runs the installed engine as a child process. Public services are replaced by FakeTransport."""

    @classmethod
    def setUpClass(cls):
        cls.scratch = tempfile.TemporaryDirectory(prefix="wb-test-tmp-")
        cls.addClassCleanup(cls.scratch.cleanup)
        cls.transport = nasty_transport()
        cls.backend = gb.Backend(transport=cls.transport, clock=lambda: 1_000_000.0)
        cls.comparison = cls.backend.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
        cls.req = ab.parse_request(GOOD)
        cls.bridge = ab.Bridge()
        with mock.patch.object(tempfile, "tempdir", cls.scratch.name):
            cls.response = cls.bridge.handoff(cls.comparison, cls.req)
            cls.zip_bytes, cls.zip_name = cls.bridge.export(cls.comparison, cls.req)
        cls.zf = assert_safe_zip(unittest.TestCase(), cls.zip_bytes)

    def member(self, rel):
        return self.zf.read("%s/%s" % (ab.ZIP_ROOT, rel))

    def test_manifest_schema_and_engine_check(self):
        resp = self.response
        self.assertEqual(resp["schema"], ab.SCHEMA)
        self.assertEqual(resp["schemaVersion"], "1.0")
        manifest = resp["handoff"]
        self.assertEqual(str(manifest.get("schema_version", manifest.get("schema"))), "1.0")
        engine = resp["engine"]
        self.assertEqual((engine["name"], engine["version"], engine["ranModel"]), ("automics", "0.4.0", False))
        self.assertEqual(engine["check"]["errors"], 0)
        self.assertEqual(engine["check"]["warnings"], 0)
        self.assertEqual((engine["check"]["ok"], engine["check"]["exitCode"]), (True, 0))
        self.assertEqual((engine["run"]["exitCode"], engine["map"]["exitCode"]), (0, 0))
        self.assertEqual([f["path"] for f in resp["files"]], list(ab.PACKAGE_FILES))

    def test_access_log_gaps_are_present_and_are_gaps(self):
        gaps = self.response["accessGaps"]
        self.assertTrue(gaps)
        self.assertTrue(all(g["status"] == "gap" and g["outcome"] == "gap" for g in gaps))
        self.assertIn("Full text of the linked paper", [g["what"] for g in gaps])
        self.assertTrue([r for r in self.response["accessLog"] if r["status"] == "read"])
        stored = [json.loads(x) for x in self.member(ab.ACCESS_LOG_PATH).decode("utf-8").splitlines()]
        self.assertEqual(stored, self.response["accessLog"])

    def test_all_three_scripts_are_the_static_source_bytes(self):
        self.assertEqual(len(self.response["scripts"]), 3)
        for name in ab.SCRIPT_NAMES:
            with open(os.path.join(ab.SCRIPT_DIR, name), "rb") as fh:
                source = fh.read()
            self.assertEqual(self.member("01_scripts/" + name), source, name)
            row = [r for r in self.response["scripts"] if r["path"] == "01_scripts/" + name][0]
            self.assertEqual(row["text"].encode("utf-8"), source, name)
            self.assertEqual(row["sha256"], hashlib.sha256(source).hexdigest(), name)
            for token in (b"onerror", b"<img", b"{{7*7}}", NASTY.encode()):
                self.assertNotIn(token, source, name)

    def test_inert_label_stays_in_data_only(self):
        label = self.comparison["a"]["label"]
        for ch in ('"', "\\", "<", "&", "'"):
            self.assertIn(ch, label)
        context = json.loads(self.member("00_inputs/context.json").decode("utf-8"))
        self.assertEqual(context["groups"]["a"]["label"], label)
        self.assertEqual(self.response["selection"]["a"], "GDS9001_1")
        # The label appears nowhere that is program text.
        for rel in ab.SCRIPT_FILES:
            self.assertNotIn(b"onerror", self.member(rel))
        self.assertNotIn(b"onerror", self.member("00_inputs/sample_values.tsv"))
        # The picture the static script drew must still be well-formed XML with no script or image element.
        import xml.etree.ElementTree as ET
        svg = self.member("03_figures/samples.svg")
        root = ET.fromstring(svg)
        tags = {el.tag.rsplit("}", 1)[-1].lower() for el in root.iter()}
        self.assertFalse(tags & {"script", "img", "foreignobject", "iframe"}, tags)
        self.assertNotIn(b"<img", svg)
        self.assertNotIn(b"</script", svg)

    def test_raw_stored_values_and_statistic(self):
        expected = ("group\tsample_id\tvalue\tpair_id\n"
                    "a\tGSM9000001\t10.0\t\na\tGSM9000002\t12.0\t\na\tGSM9000003\t14.0\t\n"
                    "b\tGSM9000004\t4.0\t\nb\tGSM9000005\t6.0\t\nb\tGSM9000006\t8.0\t\n")
        self.assertEqual(self.member("00_inputs/sample_values.tsv").decode("utf-8"), expected)
        context = json.loads(self.member("00_inputs/context.json").decode("utf-8"))
        self.assertEqual(context["comparison"]["statistic"], self.comparison["statistic"])
        self.assertEqual(context["comparison"]["difference"], 6.0)
        self.assertEqual((context["groups"]["a"]["mean"], context["groups"]["b"]["mean"]), (12.0, 6.0))
        self.assertTrue(context["comparison"]["descriptive"])
        table = json.loads(self.member("02_tables/comparison.json").decode("utf-8"))
        self.assertIn(6.0, list(flatten(table)))

    def test_no_workspace_path_escapes_into_the_package(self):
        for name in self.zf.namelist():
            data = self.zf.read(name)
            self.assertNotIn(b"wb-automics-", data, name)
            self.assertNotIn(self.scratch.name.encode(), data, name)
            self.assertNotIn(os.path.realpath(self.scratch.name).encode(), data, name)
        for step in ("run", "map", "check"):
            self.assertNotIn("wb-automics-", self.response["engine"].get(step, {}).get("output", ""))

    def test_build_leaves_no_temporary_directory(self):
        self.assertEqual(os.listdir(self.scratch.name), [])

    def test_second_request_is_served_from_the_memory_cache(self):
        with mock.patch.object(self.bridge, "_build", side_effect=AssertionError("rebuilt")):
            again = self.bridge.handoff(self.comparison, self.req)
        self.assertEqual(again["packageKey"], self.response["packageKey"])

    def test_extracted_zip_passes_the_engine_check(self):
        with tempfile.TemporaryDirectory(prefix="wb-test-extract-") as tmp:
            self.zf.extractall(tmp)           # names were proved safe by assert_safe_zip
            self.assertEqual(os.listdir(tmp), [ab.ZIP_ROOT])
            env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
            done = subprocess.run([sys.executable, "-m", "automics", "check", ab.ZIP_ROOT], cwd=tmp, env=env,
                                  stdin=subprocess.DEVNULL, capture_output=True, timeout=60)
            out, err = done.stdout.decode("utf-8", "replace"), done.stderr.decode("utf-8", "replace")
            self.assertEqual(done.returncode, 0, out + err)
            self.assertEqual(ab.parse_check(out, err), (0, 0), out + err)

    def test_paired_design_through_the_real_engine(self):
        backend = gb.Backend(transport=FakeTransport(), clock=lambda: 1_000_000.0)
        req = ab.parse_request(dict(accession="GDS9011", gene="GeneH", probe="P8", a="GDS9011_1", b="GDS9011_2",
                                    design="paired"))
        comparison = backend.compare("GDS9011", "GeneH", "P8", "GDS9011_1", "GDS9011_2", "paired")
        resp = ab.Bridge().handoff(comparison, req)
        self.assertEqual((resp["engine"]["check"]["errors"], resp["engine"]["check"]["warnings"]), (0, 0))
        self.assertEqual(resp["schemaVersion"], "1.0")
        self.assertTrue(resp["accessGaps"])
        rows = [line.split("\t") for line in resp["texts"]["00_inputs/sample_values.tsv"].splitlines()[1:]]
        paired_rows = [r for r in rows if r[3]]
        self.assertEqual(len(paired_rows), 4)                    # two pairs, both sides
        for row in rows:
            self.assertEqual(row[2], repr(float(row[2])))        # stored exactly as the service replied
        for script in resp["scripts"]:
            with open(os.path.join(ab.SCRIPT_DIR, os.path.basename(script["path"])), "rb") as fh:
                self.assertEqual(script["text"].encode("utf-8"), fh.read())

    def test_http_handoff_and_export_end_to_end(self):
        self.start(ab.Bridge(), nasty_transport())
        status, headers, body = self.post(HANDOFF, headers={"Sec-Fetch-Site": "same-origin"})
        self.assertEqual(status, 200, body[:300])
        data = json.loads(body)
        self.assertEqual((data["schema"], data["schemaVersion"]), (ab.SCHEMA, "1.0"))
        self.assertEqual((data["engine"]["check"]["errors"], data["engine"]["check"]["warnings"]), (0, 0))
        self.assertEqual(data["commands"]["check"], "python -m automics check automics-handoff")
        status, headers, body = self.post(EXPORT, headers={"Sec-Fetch-Site": "same-origin"})
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "application/zip")
        self.assertEqual(headers["Content-Disposition"], 'attachment; filename="automics-handoff.zip"')
        assert_safe_zip(self, body)
        status, _, body = self.post(HANDOFF, dict(GOOD, sha256="f" * 64))
        self.assertEqual((status, json.loads(body)["code"]), (409, "stale_comparison"))


class ZipSafetyTests(unittest.TestCase):
    def files(self):
        return {p: ("synthetic " + p).encode() for p in ab.PACKAGE_FILES}

    def test_allowlist_names_are_relative_unique_and_plain(self):
        names = list(ab.PACKAGE_FILES)
        self.assertEqual(len(set(names)), len(names))
        self.assertEqual(len({n.lower() for n in names}), len(names))
        for name in names:
            self.assertTrue(name.isascii(), name)
            self.assertFalse(name.startswith("/") or "\\" in name or ":" in name, name)
            self.assertFalse([p for p in name.split("/") if p in ("", ".", "..")], name)
            self.assertLessEqual(name.count("/"), 1, name)
            self.assertTrue("/" not in name or name.split("/")[0] in ab.PACKAGE_DIRS, name)

    def test_make_zip_uses_fixed_names_under_one_root(self):
        data = ab.make_zip(self.files())
        zf = assert_safe_zip(self, data)
        for rel, content in self.files().items():
            self.assertEqual(zf.read("%s/%s" % (ab.ZIP_ROOT, rel)), content)
        self.assertEqual(data, ab.make_zip(self.files()))        # deterministic bytes

    def test_names_never_come_from_the_mapping_keys(self):
        files = self.files()
        files["../evil.txt"] = b"x"
        files["/abs.txt"] = b"x"
        files["a\\b.txt"] = b"x"
        zf = assert_safe_zip(self, ab.make_zip(files))
        self.assertFalse([n for n in zf.namelist() if "evil" in n or "abs" in n or "\\" in n])

    def test_oversize_package_is_refused(self):
        files = self.files()
        files["02_tables/group_summary.tsv"] = os.urandom(ab.MAX_PACKAGE_BYTES + 1)
        with self.assertRaises(gb.ApiError) as cm:
            ab.make_zip(files)
        self.assertEqual((cm.exception.status, cm.exception.code), (422, "package_too_large"))

    def test_checker_rejects_hostile_archives_that_are_never_extracted(self):
        def archive(entries):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
                for name, mode in entries:
                    info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                    info.compress_type = zipfile.ZIP_DEFLATED
                    info.external_attr = mode << 16
                    with warnings.catch_warnings():
                        warnings.simplefilter("ignore")      # zipfile warns about the duplicate-name case on purpose
                        zf.writestr(info, b"x")
            return buf.getvalue()
        good = [("%s/%s" % (ab.ZIP_ROOT, p), 0o100644) for p in ab.PACKAGE_FILES]
        assert_safe_zip(self, archive(good))
        hostile = {
            "dot-dot": [("%s/../evil" % ab.ZIP_ROOT, 0o100644)] + good[1:],
            "backslash": [("%s\\README.md" % ab.ZIP_ROOT, 0o100644)] + good[1:],
            "absolute": [("/etc/README.md", 0o100644)] + good[1:],
            "duplicate": good + [good[0]],
            "case twin": good + [(good[0][0].lower().replace("readme", "ReadMe"), 0o100644)],
            "symlink kind": [(good[0][0], 0o120777)] + good[1:],
            "other root": [("elsewhere/" + p, 0o100644) for p in ab.PACKAGE_FILES],
            "extra entry": good + [("%s/extra.txt" % ab.ZIP_ROOT, 0o100644)],
        }
        for label, entries in hostile.items():
            with self.assertRaises(AssertionError, msg=label):
                assert_safe_zip(unittest.TestCase(), archive(entries))


class CollectFilesTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="wb-test-tree-")
        self.addCleanup(self._tmp.cleanup)
        self.project = os.path.join(self._tmp.name, "project")
        self.outside = os.path.join(self._tmp.name, "outside")
        os.mkdir(self.project)
        os.mkdir(self.outside)
        for d in ab.PACKAGE_DIRS:
            os.mkdir(os.path.join(self.project, d))
        self.contents = {}
        for rel in ab.PACKAGE_FILES:
            self.contents[rel] = ("synthetic " + rel).encode()
            self.write(rel, self.contents[rel])
        self.secret = os.path.join(self.outside, "secret.txt")
        with open(self.secret, "wb") as fh:
            fh.write(b"SECRET-OUTSIDE-THE-PROJECT")

    def path(self, rel):
        return os.path.join(self.project, *rel.split("/"))

    def write(self, rel, data):
        with open(self.path(rel), "wb") as fh:
            fh.write(data)

    def refused(self, status=502, code="automics_failed"):
        with self.assertRaises(gb.ApiError) as cm:
            ab.collect_files(self.project)
        self.assertEqual((cm.exception.status, cm.exception.code), (status, code))
        self.assertNotIn("SECRET", cm.exception.message)
        return cm.exception

    def symlink(self, target, link):
        try:
            os.symlink(target, link)
        except (OSError, NotImplementedError):
            self.skipTest("symlinks unavailable")

    def test_clean_tree_is_collected_exactly(self):
        self.assertEqual(ab.collect_files(self.project), self.contents)

    def test_symlinked_file_is_refused_and_not_followed(self):
        os.remove(self.path("00_inputs/context.json"))
        self.symlink(self.secret, self.path("00_inputs/context.json"))
        self.refused()

    def test_symlinked_readme_is_refused(self):
        os.remove(self.path("README.md"))
        self.symlink(self.secret, self.path("README.md"))
        self.refused()

    def test_symlinked_directory_is_refused(self):
        import shutil
        shutil.rmtree(self.path("03_figures"))
        os.mkdir(os.path.join(self.outside, "figs"))
        with open(os.path.join(self.outside, "figs", "samples.svg"), "wb") as fh:
            fh.write(b"SECRET")
        self.symlink(os.path.join(self.outside, "figs"), self.path("03_figures"))
        self.refused()

    def test_dangling_symlink_is_refused(self):
        os.remove(self.path("04_reports/handoff.json"))
        self.symlink(os.path.join(self.outside, "missing"), self.path("04_reports/handoff.json"))
        self.refused()

    def test_unexpected_entries_are_refused(self):
        for rel in ("extra.txt", "00_inputs/extra.tsv", "04_reports/evidence_report.md.bak", "01_scripts/.hidden"):
            self.write(rel, b"x")
            self.refused()
            os.remove(self.path(rel))
        os.mkdir(self.path("05_other"))
        self.refused()
        os.rmdir(self.path("05_other"))
        os.mkdir(self.path("02_tables/nested"))
        self.refused()
        os.rmdir(self.path("02_tables/nested"))
        self.assertEqual(ab.collect_files(self.project), self.contents)

    def test_special_file_in_place_of_a_regular_file_is_refused(self):
        if not hasattr(os, "mkfifo"):
            self.skipTest("mkfifo unavailable")
        os.remove(self.path("03_figures/samples.svg"))
        os.mkfifo(self.path("03_figures/samples.svg"))
        self.refused()

    def test_hard_link_alias_is_refused(self):
        try:
            os.link(self.path("README.md"), os.path.join(self.outside, "alias"))
        except (OSError, NotImplementedError):
            self.skipTest("hard links unavailable")
        self.refused()

    def test_missing_files_are_refused(self):
        os.remove(self.path("02_tables/comparison.json"))
        self.refused()
        self.write("02_tables/comparison.json", b"x")
        os.remove(self.path("README.md"))
        with self.assertRaises(gb.ApiError):
            ab.collect_files(self.project)

    def test_oversize_file_and_total_are_refused(self):
        self.write("02_tables/group_summary.tsv", b"x" * (ab.MAX_FILE_BYTES + 1))
        self.refused()
        self.write("02_tables/group_summary.tsv", self.contents["02_tables/group_summary.tsv"])
        for rel in ab.PACKAGE_FILES[:5]:
            self.write(rel, b"x" * ab.MAX_FILE_BYTES)
        self.refused(422, "package_too_large")


class BridgeLifecycleTests(unittest.TestCase):
    """Build failures, cleanup, cache and child-process handling. The engine itself is replaced here."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="wb-test-life-")
        self.addCleanup(self._tmp.cleanup)
        patcher = mock.patch.object(tempfile, "tempdir", self._tmp.name)
        patcher.start()
        self.addCleanup(patcher.stop)
        backend = gb.Backend(transport=FakeTransport(), clock=lambda: 1_000_000.0)
        self.comparison = backend.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
        self.req = ab.parse_request(GOOD)
        self.now = [1000.0]
        self.bridge = ab.Bridge(engine_probe=lambda: None, clock=lambda: self.now[0])
        self.quiet = mock.patch.object(sys, "stderr", io.StringIO())
        self.quiet.start()
        self.addCleanup(self.quiet.stop)

    def build_error(self, code):
        with self.assertRaises(gb.ApiError) as cm:
            self.bridge.package(self.comparison, self.req)
        self.assertEqual(cm.exception.code, code)
        return cm.exception

    def test_timeout_removes_the_workspace_and_frees_the_slot(self):
        timeout = gb.ApiError(504, "too long", "automics_timeout")
        with mock.patch.object(self.bridge, "_run", side_effect=timeout) as run:
            self.assertEqual(self.build_error("automics_timeout").status, 504)
            self.build_error("automics_timeout")
            self.assertEqual(run.call_count, 2)                  # a failure is never cached
        self.assertEqual(os.listdir(self._tmp.name), [])
        self.assertEqual(self.bridge._inflight, {})
        for _ in range(ab.MAX_CONCURRENT_BUILDS):                # both slots were released
            self.assertTrue(self.bridge._slots.acquire(blocking=False))

    def test_engine_step_failure_and_failed_check_give_502_and_clean_up(self):
        with mock.patch.object(self.bridge, "_run", return_value=(1, "", "boom")):
            self.assertEqual(self.build_error("automics_failed").status, 502)
        ok = (0, "ok", "")
        with mock.patch.object(self.bridge, "_run", side_effect=[ok, ok, (0, '{"errors": 0, "warnings": 2}', "")]):
            self.build_error("automics_check_failed")
        with mock.patch.object(self.bridge, "_run", side_effect=[ok, ok, (1, '{"errors": 0, "warnings": 0}', "")]):
            self.build_error("automics_check_failed")
        with mock.patch.object(self.bridge, "_run", side_effect=[ok, ok, (0, "no counts here", "")]):
            self.build_error("automics_check_failed")           # unreadable counts are never read as zero
        self.assertEqual(os.listdir(self._tmp.name), [])

    def test_a_third_concurrent_build_gets_busy_and_is_not_queued(self):
        for _ in range(ab.MAX_CONCURRENT_BUILDS):
            self.assertTrue(self.bridge._slots.acquire(blocking=False))
        with mock.patch.object(self.bridge, "_build") as build:
            self.assertEqual(self.build_error("busy").status, 503)
            build.assert_not_called()
        self.assertEqual(self.bridge._inflight, {})

    def test_packages_are_cached_in_memory_until_the_ttl_expires(self):
        pkg = ab.Package()
        with mock.patch.object(self.bridge, "_build", return_value=pkg) as build:
            self.assertIs(self.bridge.package(self.comparison, self.req), pkg)
            self.assertIs(self.bridge.package(self.comparison, self.req), pkg)
            self.assertEqual(build.call_count, 1)
            changed = dict(self.req, question="another question")
            self.bridge.package(self.comparison, changed)         # other inputs, other key
            self.assertEqual(build.call_count, 2)
            self.now[0] += ab.CACHE_TTL + 1
            self.bridge.package(self.comparison, self.req)
            self.assertEqual(build.call_count, 3)
        self.assertEqual(os.listdir(self._tmp.name), [])          # nothing is written for the cache

    def test_kill_group_sends_sigkill_to_the_group_and_tolerates_errors(self):
        proc = mock.Mock(pid=4242)
        with mock.patch.object(ab.os, "killpg") as killpg:
            ab._kill_group(proc)
        killpg.assert_called_once_with(4242, signal.SIGKILL)
        proc.wait.assert_called_once()
        proc = mock.Mock(pid=4243)
        proc.wait.side_effect = subprocess.TimeoutExpired("x", 5)
        with mock.patch.object(ab.os, "killpg", side_effect=ProcessLookupError()):
            ab._kill_group(proc)                                   # neither error escapes

    @unittest.skipUnless(os.name == "posix", "needs a POSIX shell")
    def test_real_timeout_kills_the_child_and_reports_504(self):
        script = os.path.join(self._tmp.name, "fake-python")
        with open(script, "w") as fh:
            fh.write('#!/bin/sh\necho $$ > "$HOME/pid"\nexec sleep 30\n')
        os.chmod(script, 0o755)
        bridge = ab.Bridge(python=script, timeout=0.5, engine_probe=lambda: None)
        project, scratch = os.path.join(self._tmp.name, "p"), os.path.join(self._tmp.name, "s")
        os.mkdir(project)
        os.mkdir(scratch)
        started = time.monotonic()
        with self.assertRaises(gb.ApiError) as cm:
            bridge._run("run", project, bridge._env(scratch))
        self.assertEqual((cm.exception.status, cm.exception.code), (504, "automics_timeout"))
        self.assertLess(time.monotonic() - started, 10)
        with open(os.path.join(scratch, "pid")) as fh:
            pid = int(fh.read())
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)

    def test_missing_interpreter_is_reported_as_unavailable(self):
        bridge = ab.Bridge(python=os.path.join(self._tmp.name, "no-such-python"), engine_probe=lambda: None)
        with self.assertRaises(gb.ApiError) as cm:
            bridge._run("run", self._tmp.name, bridge._env(self._tmp.name))
        self.assertEqual((cm.exception.status, cm.exception.code), (503, "automics_unavailable"))

    def test_parse_check_reads_counts_and_never_guesses_zero(self):
        self.assertEqual(ab.parse_check('{"errors": 0, "warnings": 0}', ""), (0, 0))
        self.assertEqual(ab.parse_check('{"summary": {"errors": [1], "warnings": 3}}', ""), (1, 3))
        self.assertEqual(ab.parse_check("check: 2 errors, 1 warning", ""), (2, 1))
        self.assertEqual(ab.parse_check("", "0 errors 0 warnings"), (0, 0))
        for text in ("", "all good", '{"errors": true, "warnings": 0}', '{"errors": 0}', "[]"):
            self.assertIsNone(ab.parse_check(text, ""), text)


if __name__ == "__main__":
    unittest.main()
