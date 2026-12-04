"""Bridge from one Workbench comparison to a checked Automics 0.4.0 handoff package.

Server side only. Standard library only. The pinned, installed Automics wheel is the engine and is never
modified. It runs as a child process:

    [sys.executable, "-m", "automics", "run" | "map" | "check", "."]

(`python -m automics.cli` is import-only and does nothing.)

Safety model
  * Every dynamic value (accession, gene, probe, groups, sample IDs, deposited values, statistic, the visitor's
    question and Grill Me answers) lives in two data files, 00_inputs/context.json and 00_inputs/sample_values.tsv.
    They are copied from the verified Backend.compare reply, never from the POST body.
  * The three analysis scripts are checked-in static bytes (workbench/01_scripts). No program text, command string,
    output path or archive name is built from data.
  * Each build runs in its own TemporaryDirectory, in a new session, with a 15 s timeout, killpg and reaping.
    At most two builds run at once. A third gets a busy error and is never queued.
  * Packages are cached in memory only (TTLCache, 8 entries). Nothing is written to a cache on disk.
  * The package is collected from a fixed allowlist of project-relative regular files. Symlinks, hard-link aliases,
    unexpected names and oversize files fail the build.
  * The engine's own check must report 0 errors and 0 warnings, or no package is returned.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import os
import re
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from importlib import metadata

from geo_backend import ApiError, TTLCache

ENGINE_NAME = "automics"
ENGINE_VERSION = "0.4.0"
COMMAND_TIMEOUT = 15.0
MAX_OUTPUT_BYTES = 64 * 1024
MAX_ROWS = 5000
MAX_FILE_BYTES = 1024 * 1024
MAX_PACKAGE_BYTES = 4 * 1024 * 1024
MAX_LIST = 200
CACHE_ENTRIES = 8
CACHE_TTL = 900.0
MAX_CONCURRENT_BUILDS = 2
MAX_QUESTION = 500
ZIP_ROOT = "automics-handoff"
ZIP_NAME = "automics-handoff.zip"
SCHEMA = "workbench-handoff/1"

SCRIPT_DIR = os.path.join(os.path.dirname(os.path.realpath(__file__)), "01_scripts")
SCRIPT_NAMES = ("01_summarize_groups.py", "02_plot_samples.py", "03_write_report.py")
README_PATH = "README.md"           # written by the engine's run/map; a standalone `automics check` requires it
ACCESS_LOG_PATH = "00_inputs/access_log.jsonl"
INPUT_FILES = ("00_inputs/context.json", "00_inputs/sample_values.tsv", ACCESS_LOG_PATH)
DERIVED_FILES = ("02_tables/group_summary.tsv", "02_tables/comparison.json", "03_figures/samples.svg",
                 "04_reports/evidence_report.md", "04_reports/handoff.json")
SCRIPT_FILES = tuple("01_scripts/" + n for n in SCRIPT_NAMES)
PACKAGE_FILES = (README_PATH,) + INPUT_FILES + SCRIPT_FILES + DERIVED_FILES      # the whole allowlist, in zip order
PACKAGE_DIRS = ("00_inputs", "01_scripts", "02_tables", "03_figures", "04_reports")
HANDOFF_PATH = "04_reports/handoff.json"
_KIND = {"README.md": "readme", "00_inputs": "input", "01_scripts": "script", "02_tables": "table",
         "03_figures": "figure", "04_reports": "report"}

GRILL_CHOICES = {
    "organism": ("human", "mouse", "unknown"),
    "context": ("tissue", "cell_line", "unknown"),
    "claim": ("expression", "survival", "causation", "unknown"),
}
REQUEST_KEYS = frozenset(["accession", "gene", "probe", "a", "b", "design", "sha256", "question", "grill"])
_CTRL = re.compile(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff\ufffe\uffff]")
_SHA = re.compile(r"[0-9a-f]{64}")
_URL = re.compile(r"https://[A-Za-z0-9.-]+(?:/[A-Za-z0-9._~:/?#=&%+-]*)?")
_HEADER = re.compile(r"# (Purpose|Inputs|Outputs): ?(.*)")

_UNAVAILABLE = ("Automics 0.4.0 is not installed for this server, so handoff packages are unavailable. "
                "Study discovery and comparison still work.")


def _unavailable():
    return ApiError(503, _UNAVAILABLE, "automics_unavailable")


# --------------------------------------------------------------------------
# Request validation (closed schema; selectors only, never measurements)
# --------------------------------------------------------------------------
def _text(value, name, limit, required=True):
    if value is None and not required:
        return None
    if not isinstance(value, str):
        raise ApiError(400, "Field %s must be text." % name, "bad_request")
    if _CTRL.search(value.replace("\n", " ").replace("\t", " ").replace("\r", " ")):
        raise ApiError(400, "Field %s has control characters." % name, "bad_request")
    value = " ".join(value.split())
    if len(value) > limit:
        raise ApiError(400, "Field %s is too long (at most %d characters)." % (name, limit), "bad_request")
    if not value and required:
        raise ApiError(400, "Field %s is required." % name, "bad_request")
    return value


def parse_request(body):
    """Validate the decoded JSON body. Returns a normalised dict. Raises ApiError(400)."""
    if not isinstance(body, dict):
        raise ApiError(400, "The request body must be a JSON object.", "bad_request")
    extra = sorted(str(k) for k in body if k not in REQUEST_KEYS)
    if extra:
        raise ApiError(400, "Unknown field: %s." % extra[0][:40], "bad_request")
    out = {name: _text(body.get(name), name, 64) for name in ("accession", "gene", "a", "b")}
    out["probe"] = _text(body.get("probe"), "probe", 64, required=False) or None
    design = _text(body.get("design"), "design", 16, required=False) or "unpaired"
    if design.casefold() not in ("paired", "unpaired"):
        raise ApiError(400, "Field design must be paired or unpaired.", "bad_request")
    out["design"] = design.casefold()
    sha = body.get("sha256")
    if sha is not None and (not isinstance(sha, str) or not _SHA.fullmatch(sha)):
        raise ApiError(400, "Field sha256 must be 64 lowercase hex characters.", "bad_request")
    out["sha256"] = sha
    out["question"] = _text(body.get("question"), "question", MAX_QUESTION, required=False) or ""
    grill = body.get("grill")
    if grill is None:
        grill = {}
    if not isinstance(grill, dict):
        raise ApiError(400, "Field grill must be an object.", "bad_request")
    for key in grill:
        if key not in GRILL_CHOICES:
            raise ApiError(400, "Unknown grill field: %s." % str(key)[:40], "bad_request")
    out["grill"] = {}
    for key, choices in GRILL_CHOICES.items():
        value = grill.get(key, "unknown")
        if not isinstance(value, str) or value not in choices:
            raise ApiError(400, "Field grill.%s must be one of: %s." % (key, ", ".join(choices)), "bad_request")
        out["grill"][key] = value
    return out


# --------------------------------------------------------------------------
# The two data files, copied from the verified comparison
# --------------------------------------------------------------------------
def _s(value, limit):
    if value is None:
        return None
    text = " ".join(_CTRL.sub(" ", str(value)).split())
    return text[: limit - 1] + "\u2026" if len(text) > limit else text


def _url(value):
    return value if isinstance(value, str) and len(value) <= 300 and _URL.fullmatch(value) else None


def _int(value):
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _capped(items, limit=MAX_LIST):
    items = [_s(i, 64) for i in (items or [])]
    return items[:limit], len(items)


def _side(side):
    omitted, omitted_n = _capped(side.get("omittedSampleIds"))
    return {"id": _s(side.get("id"), 64), "label": _s(side.get("label"), 200), "factor": _s(side.get("factor"), 100),
            "n": _int(side.get("n")), "available": _int(side.get("available")), "omitted": _int(side.get("omitted")),
            "omittedSampleIds": omitted, "omittedSampleIdCount": omitted_n, "mean": float(side["mean"])}


def build_access_log(comparison):
    """What this package did and did not look at. Gaps are gaps, never negatives."""
    cite = comparison.get("citation") or {}
    acc = _s(comparison.get("accession"), 20)
    log = [
        {"source": "NCBI GEO DataSets catalogue", "what": "Study record %s" % acc, "status": "read",
         "url": _url(comparison.get("studyUrl")),
         "reason": "Title, organism, sample count and linked paper numbers were read from the catalogue."},
        {"source": "NCBI GEO DataSet SOFT file", "what": "Data file for %s" % acc, "status": "read",
         "url": _url(comparison.get("dataUrl")),
         "reason": "Downloaded once and hashed (SHA-256 %s). Sample values were copied from it unchanged."
                   % _s(comparison.get("sha256"), 64)},
    ]
    status = cite.get("status")
    pubmed = {"source": "PubMed", "url": _url(cite.get("url"))}
    if status in ("available", "no_short_excerpt"):
        log.append(dict(pubmed, what="Title and abstract of the linked paper", status="read",
                        reason="Read from PubMed (status: %s)." % _s(status, 30)))
    elif status == "no_abstract":
        log.append(dict(pubmed, what="Title of the linked paper", status="read",
                        reason="Read from PubMed (status: no_abstract)."))
        log.append(dict(pubmed, what="Abstract of the linked paper", status="gap",
                        reason="PubMed has no abstract for this paper. Not a negative result."))
    else:
        log.append(dict(pubmed, what="Title and abstract of the linked paper", status="gap",
                        reason="Not available to this package: %s Not a negative result." % _s(cite.get("message"), 200)))
    log += [
        {"source": "The paper", "what": "Full text of the linked paper", "status": "gap", "url": None,
         "reason": "Not accessed. This package did not read the paper. Not a negative result."},
        {"source": "GEO sample and supplementary files", "what": "Raw or processed files beyond the one data table",
         "status": "gap", "url": None, "reason": "Not accessed. Not a negative result."},
        {"source": "Outcome records", "what": "Patient outcomes, survival or clinical records", "status": "gap", "url": None,
         "reason": "Not part of a gene-expression table and not accessed. Not a negative result."},
    ]
    left = sum(_int((comparison.get(k) or {}).get("omitted")) or 0 for k in ("a", "b"))
    if left:
        log.append({"source": "GEO data file", "what": "Samples without a numeric value for this probe", "status": "gap",
                    "url": None, "reason": "%d sample(s) were left out of the averages. Not a negative result." % left})
    return log


def make_inputs(comparison, req):
    """Return (context dict, context.json bytes, sample_values.tsv bytes). Deterministic for one comparison."""
    cite = comparison.get("citation") or {}
    a, b = comparison["a"], comparison["b"]
    if len(a["samples"]) + len(b["samples"]) > MAX_ROWS:
        raise ApiError(422, "This comparison has too many samples for a handoff package (limit %d)." % MAX_ROWS,
                       "package_too_large")
    paired = comparison.get("paired")
    pair_of = {}
    if paired:
        for pair in paired.get("pairs") or []:
            pair_of[pair["a"]["id"]] = pair["subset"]
            pair_of[pair["b"]["id"]] = pair["subset"]
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter="\t", lineterminator="\n")
    writer.writerow(["group", "sample_id", "value", "pair_id"])
    for key, side in (("a", a), ("b", b)):
        for sample in side["samples"]:
            writer.writerow([key, _s(sample["id"], 64), repr(float(sample["value"])), pair_of.get(sample["id"], "")])
    tsv = buf.getvalue().encode("utf-8")

    paired_ctx = None
    if paired:
        ua, ua_n = _capped(paired.get("unpairedA"))
        ub, ub_n = _capped(paired.get("unpairedB"))
        paired_ctx = {"factor": _s(paired.get("factor"), 100), "nPairs": _int(paired.get("nPairs")),
                      "unpairedA": ua, "unpairedACount": ua_n, "unpairedB": ub, "unpairedBCount": ub_n,
                      "unusableIndividualSubsets": _int(paired.get("unusableIndividualSubsets")),
                      "note": _s(paired.get("note"), 300),
                      "pairs": [{"subset": _s(p["subset"], 64), "individual": _s(p["individual"], 200)}
                                for p in (paired.get("pairs") or [])[:MAX_LIST]]}
    context = {
        "schema": "workbench-comparison-context/1",
        "question": req["question"],
        "grill": dict(req["grill"]),
        "study": {
            "accession": _s(comparison["accession"], 20), "title": _s(comparison.get("title"), 500),
            "organism": _s(comparison.get("organism"), 100), "sampleCount": _int(comparison.get("sampleCount")),
            "studyUrl": _url(comparison.get("studyUrl")), "paperUrl": _url(comparison.get("paperUrl")),
            "dataUrl": _url(comparison.get("dataUrl")), "sha256": _s(comparison.get("sha256"), 64),
            "hashedBytes": _int((comparison.get("hashed") or {}).get("bytes")),
            "valueType": _s(comparison.get("valueType"), 200), "valueTransform": _s(comparison.get("valueTransform"), 100),
            "units": _s(comparison.get("units"), 300), "unitsNote": _s(comparison.get("unitsNote"), 500),
            "dataUpdated": _s((comparison.get("dataVersion") or {}).get("updateDate"), 40),
            "downloadedAt": _s((comparison.get("dataVersion") or {}).get("downloadedAt"), 40),
            "pubmedIds": [_s(p, 12) for p in (comparison.get("pubmedIds") or [])[:20]],
            "citation": {"status": _s(cite.get("status"), 30), "pmid": _s(cite.get("pmid"), 12),
                         "title": _s(cite.get("title"), 500), "year": _int(cite.get("year")),
                         "source": _s(cite.get("source"), 100), "url": _url(cite.get("url")),
                         "excerpt": _s(cite.get("excerpt"), 600), "excerptSection": _s(cite.get("excerptSection"), 60),
                         "message": _s(cite.get("message"), 300)},
        },
        "comparison": {
            "gene": _s(comparison["gene"], 64), "probe": _s(comparison["probe"], 64), "design": comparison["design"],
            "statistic": _s(comparison.get("statistic"), 300),
            "differenceMeaning": _s(comparison.get("differenceMeaning"), 200),
            "difference": float(comparison["difference"]), "selectedFactor": _s(comparison.get("selectedFactor"), 100),
            "otherFactors": [_s(f, 100) for f in (comparison.get("otherFactors") or [])[:MAX_LIST]],
            "factorNote": _s(comparison.get("factorNote"), 600), "nMeaning": _s(comparison.get("nMeaning"), 300),
            "interpretation": _s(comparison.get("interpretation"), 800), "note": _s(comparison.get("note"), 500),
            "descriptive": True,
        },
        "groups": {"a": _side(a), "b": _side(b)},
        "paired": paired_ctx,
    }
    raw = json.dumps(context, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False).encode("utf-8") + b"\n"
    return context, raw, tsv


def make_access_log(comparison):
    """The access records as fixed 00_inputs/access_log.jsonl bytes. `outcome` is the engine's string field:
    "gap" for something not accessed, "read" for something accessed."""
    lines = [json.dumps(dict(rec, outcome="gap" if rec["status"] == "gap" else "read"), ensure_ascii=False,
                        sort_keys=True, allow_nan=False) for rec in build_access_log(comparison)]
    return ("\n".join(lines) + "\n").encode("utf-8")


# --------------------------------------------------------------------------
# Static scripts
# --------------------------------------------------------------------------
class ScriptTemplate:
    def __init__(self, name, data):
        self.path = "01_scripts/" + name
        self.data = data
        fields = {}
        for line in data.decode("utf-8").split("\n")[:3]:
            m = _HEADER.fullmatch(line)
            if m:
                fields[m.group(1)] = m.group(2).strip()
        if sorted(fields) != ["Inputs", "Outputs", "Purpose"]:
            raise RuntimeError("script %s lacks its three header lines" % name)
        self.purpose = fields["Purpose"]
        self.inputs = [p.strip() for p in fields["Inputs"].split(",") if p.strip()]
        self.outputs = [p.strip() for p in fields["Outputs"].split(",") if p.strip()]
        for p in self.inputs + self.outputs:
            if p not in PACKAGE_FILES:
                raise RuntimeError("script %s names %s, which is not a package file" % (name, p))

    @property
    def sha256(self):
        return hashlib.sha256(self.data).hexdigest()


def load_scripts(directory=SCRIPT_DIR):
    out = []
    for name in SCRIPT_NAMES:
        with open(os.path.join(directory, name), "rb") as fh:
            data = fh.read(MAX_FILE_BYTES + 1)
        if len(data) > MAX_FILE_BYTES:
            raise RuntimeError("script %s is too large" % name)
        out.append(ScriptTemplate(name, data))
    return out


# --------------------------------------------------------------------------
# Engine
# --------------------------------------------------------------------------
def engine_ready():
    """Raise 503 automics_unavailable unless the pinned wheel is installed. Does not import the engine."""
    try:
        dist = metadata.distribution(ENGINE_NAME)
        version = dist.version
    except metadata.PackageNotFoundError:
        raise _unavailable()
    if version != ENGINE_VERSION:
        raise _unavailable()
    names = {str(f).replace("\\", "/") for f in (dist.files or [])}
    if "automics/__main__.py" not in names:
        raise _unavailable()
    if not hasattr(os, "killpg") or not sys.executable or not os.path.isfile(sys.executable):
        raise _unavailable()


def _drain(stream, sink):
    try:
        while True:
            chunk = stream.read1(8192) if hasattr(stream, "read1") else stream.read(8192)
            if not chunk:
                return
            room = MAX_OUTPUT_BYTES - len(sink)
            if room > 0:
                sink.extend(chunk[:room])
    except (OSError, ValueError):
        return


def _kill_group(proc):
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except OSError:
        pass
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        pass


def _count(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, (list, tuple)):
        return len(value)
    return None


def parse_check(stdout, stderr):
    """(errors, warnings) from the engine's check output, or None when they cannot be read. Never guesses zero."""
    try:
        obj = json.loads(stdout)
    except ValueError:
        obj = None
    if isinstance(obj, dict):
        for holder in (obj, obj.get("summary"), obj.get("counts")):
            if isinstance(holder, dict):
                e, w = _count(holder.get("errors")), _count(holder.get("warnings"))
                if e is not None and w is not None:
                    return e, w
    text = stdout + "\n" + stderr
    e = re.search(r"\b(\d+)\s+errors?\b", text, re.I)
    w = re.search(r"\b(\d+)\s+warnings?\b", text, re.I)
    return (int(e.group(1)), int(w.group(1))) if e and w else None


class Package:
    __slots__ = ("key", "files", "handoff", "schema_version", "steps", "scripts", "zip_bytes", "access_log")


class Bridge:
    def __init__(self, python=None, timeout=COMMAND_TIMEOUT, engine_probe=engine_ready, scripts=None, clock=time.time):
        self.python = python or sys.executable
        self.timeout = timeout
        self._probe = engine_probe
        self._scripts = scripts
        self._cache = TTLCache(CACHE_ENTRIES, CACHE_TTL, clock)
        self._slots = threading.BoundedSemaphore(MAX_CONCURRENT_BUILDS)
        self._lock = threading.Lock()
        self._inflight = {}

    # ---- public ----------------------------------------------------------
    def ensure_ready(self):
        self._probe()

    def handoff(self, comparison, req):
        """JSON-ready response for POST /api/automics/handoff."""
        return self._response(self.package(comparison, req), req, comparison)

    def export(self, comparison, req):
        """(zip bytes, fixed filename) for POST /api/automics/export."""
        return make_zip(self.package(comparison, req).files), ZIP_NAME

    def package(self, comparison, req):
        self.ensure_ready()
        scripts = self._script_set()
        _context, context_bytes, tsv_bytes = make_inputs(comparison, req)
        log_bytes = make_access_log(comparison)
        key = package_key(scripts, context_bytes, tsv_bytes)
        hit = self._cache.get(key)
        if hit is not None:
            return hit
        with self._lock:
            event = self._inflight.get(key)
            owner = event is None
            if owner:
                event = self._inflight[key] = threading.Event()
        if not owner:
            event.wait(self.timeout * 4 + 10)
            hit = self._cache.get(key)
            if hit is not None:
                return hit
            raise ApiError(503, "The package is still being built. Try again in a moment.", "busy")
        try:
            if not self._slots.acquire(blocking=False):
                raise ApiError(503, "The server is busy building packages. Try again in a moment.", "busy")
            try:
                pkg = self._build(key, scripts, context_bytes, tsv_bytes, req, log_bytes)
            finally:
                self._slots.release()
            self._cache.put(key, pkg)
            return pkg
        finally:
            with self._lock:
                self._inflight.pop(key, None)
            event.set()

    # ---- build -----------------------------------------------------------
    def _script_set(self):
        if self._scripts is None:
            try:
                self._scripts = load_scripts()
            except (OSError, RuntimeError, UnicodeDecodeError) as exc:
                sys.stderr.write("automics_bridge: script templates unreadable: %r\n" % (exc,))
                raise ApiError(500, "Internal server error.", "internal_error")
        return self._scripts

    def _env(self, scratch):
        env = {
            "PATH": os.path.dirname(self.python) + os.pathsep + os.environ.get("PATH", os.defpath),
            "HOME": scratch, "TMPDIR": scratch, "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8",
            "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1",
        }
        for name in ("PYTHONPATH", "VIRTUAL_ENV"):
            if os.environ.get(name):
                env[name] = os.environ[name]
        return env

    def _run(self, step, project, env):
        cmd = [self.python, "-m", ENGINE_NAME, step, "."]
        try:
            proc = subprocess.Popen(cmd, cwd=project, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, start_new_session=True, close_fds=True)
        except OSError:
            raise _unavailable()
        out, err = bytearray(), bytearray()
        readers = [threading.Thread(target=_drain, args=(proc.stdout, out), daemon=True),
                   threading.Thread(target=_drain, args=(proc.stderr, err), daemon=True)]
        for t in readers:
            t.start()
        timed_out = False
        code = None
        try:
            try:
                code = proc.wait(timeout=self.timeout)
            except subprocess.TimeoutExpired:
                timed_out = True
        finally:
            _kill_group(proc)
            for t in readers:
                t.join(2)
            for stream in (proc.stdout, proc.stderr):
                try:
                    stream.close()
                except OSError:
                    pass
        if timed_out:
            raise ApiError(504, "Automics took too long to build the package (%d s limit)." % int(self.timeout),
                           "automics_timeout")
        return code, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")

    def _build(self, key, scripts, context_bytes, tsv_bytes, req, log_bytes):
        with tempfile.TemporaryDirectory(prefix="wb-automics-") as tmp:
            project, scratch = os.path.join(tmp, "project"), os.path.join(tmp, "scratch")
            os.mkdir(project)
            os.mkdir(scratch)
            for d in PACKAGE_DIRS:
                os.mkdir(os.path.join(project, d))
            expected = {INPUT_FILES[0]: context_bytes, INPUT_FILES[1]: tsv_bytes, ACCESS_LOG_PATH: log_bytes}
            expected.update({s.path: s.data for s in scripts})
            for rel, data in expected.items():
                with open(os.path.join(project, *rel.split("/")), "xb") as fh:
                    fh.write(data)
            env = self._env(scratch)
            hidden = [tmp, os.path.realpath(tmp)]
            steps = {}
            for step in ("run", "map", "check"):
                code, out, err = self._run(step, project, env)
                steps[step] = {"exitCode": code, "output": _scrub(out.strip(), hidden)[:8000]}
                if step != "check" and code != 0:
                    sys.stderr.write("automics_bridge: %s failed (%s): %s\n" % (step, code, _scrub(err, hidden)[:500]))
                    raise ApiError(502, "Automics could not build the package (step: %s)." % step, "automics_failed")
            counts = parse_check(out, err)
            if code != 0 or counts != (0, 0):
                sys.stderr.write("automics_bridge: check exit=%s counts=%s: %s\n"
                                 % (code, counts, _scrub(out + "\n" + err, hidden)[:500]))
                raise ApiError(502, "The Automics package check did not report 0 errors and 0 warnings.",
                               "automics_check_failed")
            steps["check"].update(errors=counts[0], warnings=counts[1])
            files = collect_files(project)
            leak = [h.encode("utf-8") for h in hidden if h]
            if any(token in data for data in files.values() for token in leak):
                raise ApiError(502, "Automics wrote a workspace path into the package, so it was not used.",
                               "automics_failed")
        for rel, data in expected.items():
            if files[rel] != data:
                raise ApiError(502, "Automics changed a file that must stay as written (%s)." % rel, "automics_failed")
        def _no_constant(_name):
            raise ValueError("non-finite number")

        try:
            handoff = json.loads(files[HANDOFF_PATH].decode("utf-8"), parse_constant=_no_constant)
        except (ValueError, UnicodeDecodeError, RecursionError):
            raise ApiError(502, "Automics wrote a handoff that could not be read.", "automics_failed")
        version = handoff.get("schema_version", handoff.get("schema")) if isinstance(handoff, dict) else None
        if isinstance(version, bool) or str(version) not in ("1.0", "1"):
            raise ApiError(502, "Automics wrote a handoff with an unexpected schema version.", "automics_failed")
        pkg = Package()
        pkg.key, pkg.files, pkg.steps, pkg.scripts = key, files, steps, scripts
        pkg.handoff = handoff
        pkg.schema_version = "1.0"
        pkg.zip_bytes = len(make_zip(files))
        pkg.access_log = [json.loads(line) for line in files[ACCESS_LOG_PATH].decode("utf-8").splitlines()]
        return pkg

    # ---- response --------------------------------------------------------
    def _response(self, pkg, req, comparison):
        selection = {k: req[k] for k in ("accession", "gene", "probe", "a", "b", "design", "sha256", "question")}
        selection["grill"] = dict(req["grill"])
        resolved = {"accession": comparison["accession"], "gene": comparison["gene"], "probe": comparison["probe"],
                    "a": comparison["a"]["id"], "b": comparison["b"]["id"], "design": comparison["design"],
                    "sha256": comparison["sha256"]}
        script_rows = [{"path": s.path, "purpose": s.purpose, "inputs": s.inputs, "outputs": s.outputs,
                        "sha256": s.sha256, "text": s.data.decode("utf-8")} for s in pkg.scripts]
        output_map = [{"output": o, "script": s.path, "inputs": s.inputs} for s in pkg.scripts for o in s.outputs]
        files = [{"path": p, "bytes": len(pkg.files[p]), "sha256": hashlib.sha256(pkg.files[p]).hexdigest(),
                  "kind": "manifest" if p == HANDOFF_PATH else _KIND[p.split("/")[0]]} for p in PACKAGE_FILES]
        texts = {p: pkg.files[p].decode("utf-8") for p in PACKAGE_FILES if not p.startswith("01_scripts/")}
        return {
            "schema": SCHEMA,
            "packageKey": pkg.key,
            "schemaVersion": pkg.schema_version,
            "engine": {"name": ENGINE_NAME, "version": ENGINE_VERSION, "ranModel": False,
                       "command": "python -m automics",
                       "run": pkg.steps["run"], "map": pkg.steps["map"],
                       "check": {"ok": True, "exitCode": 0, "errors": 0, "warnings": 0,
                                 "output": pkg.steps["check"]["output"]}},
            "selection": selection,
            "resolved": resolved,
            "handoff": pkg.handoff,
            "outputMap": output_map,
            "scripts": script_rows,
            "files": files,
            "texts": texts,
            "figure": {"path": "03_figures/samples.svg", "svg": texts["03_figures/samples.svg"],
                       "note": "Show through an img element or a Blob URL. Never insert it as HTML."},
            "report": {"path": "04_reports/evidence_report.md", "text": texts["04_reports/evidence_report.md"]},
            "accessLog": pkg.access_log,
            "accessGaps": [e for e in pkg.access_log if e.get("status") == "gap"],
            "commands": {
                "folder": ZIP_ROOT,
                "run": "python -m automics run %s" % ZIP_ROOT,
                "dryRun": "python -m automics run %s --dry-run" % ZIP_ROOT,
                "map": "python -m automics map %s" % ZIP_ROOT,
                "check": "python -m automics check %s" % ZIP_ROOT,
            },
            "export": {"method": "POST", "path": "/api/automics/export", "filename": ZIP_NAME,
                       "zipBytes": pkg.zip_bytes, "root": ZIP_ROOT},
            "provenance": {"ranModel": False,
                           "note": "This package records one comparison from the current service reply. It adds no finding. "
                                   "The Automics check covers the package, not the biology."},
        }


# --------------------------------------------------------------------------
# Helpers: key, scrubbing, collection, zip
# --------------------------------------------------------------------------
def package_key(scripts, context_bytes, tsv_bytes):
    ident = [ENGINE_NAME, ENGINE_VERSION, sorted((s.path, s.sha256) for s in scripts),
             hashlib.sha256(context_bytes).hexdigest(), hashlib.sha256(tsv_bytes).hexdigest()]
    return hashlib.sha256(json.dumps(ident, separators=(",", ":"), sort_keys=True).encode("utf-8")).hexdigest()


def _scrub(text, hidden):
    for path in sorted({h for h in hidden if h}, key=len, reverse=True):
        text = text.replace(path, "<workspace>")
    return text


def _read_regular(path):
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(path, flags)
    except OSError:
        raise ApiError(502, "The package contains a file that is not allowed.", "automics_failed")
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or st.st_size > MAX_FILE_BYTES:
            raise ApiError(502, "The package contains a file that is not allowed.", "automics_failed")
        chunks, total = [], 0
        while True:
            chunk = os.read(fd, 65536)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_FILE_BYTES:
                raise ApiError(502, "The package contains a file that is too large.", "package_too_large")
            chunks.append(chunk)
        return b"".join(chunks)
    finally:
        os.close(fd)


def collect_files(project):
    """Read exactly the allowlisted files under project. Anything else (symlink, hard-link alias, unexpected name,
    missing file, oversize file) fails the build."""
    bad = ApiError(502, "The package contains an entry that is not allowed.", "automics_failed")
    files, total = {}, 0
    with os.scandir(project) as top:
        for entry in top:
            if entry.name == README_PATH:
                if entry.is_symlink() or not entry.is_file(follow_symlinks=False):
                    raise bad
            elif entry.name not in PACKAGE_DIRS or entry.is_symlink() or not entry.is_dir(follow_symlinks=False):
                raise bad
    files[README_PATH] = _read_regular(os.path.join(project, README_PATH))
    total = len(files[README_PATH])
    for d in PACKAGE_DIRS:
        with os.scandir(os.path.join(project, d)) as it:
            for entry in it:
                rel = d + "/" + entry.name
                if rel not in PACKAGE_FILES or entry.is_symlink() or not entry.is_file(follow_symlinks=False):
                    raise bad
                data = _read_regular(entry.path)
                total += len(data)
                if total > MAX_PACKAGE_BYTES:
                    raise ApiError(422, "The package is too large.", "package_too_large")
                files[rel] = data
    if set(files) != set(PACKAGE_FILES):
        raise ApiError(502, "The package is missing an expected file.", "automics_failed")
    return files


def make_zip(files):
    """Deterministic zip of the allowlisted files under one fixed root folder. Names come only from PACKAGE_FILES."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for rel in PACKAGE_FILES:
            info = zipfile.ZipInfo("%s/%s" % (ZIP_ROOT, rel), (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            zf.writestr(info, files[rel])
    data = buf.getvalue()
    if len(data) > MAX_PACKAGE_BYTES:
        raise ApiError(422, "The package is too large to export.", "package_too_large")
    return data
