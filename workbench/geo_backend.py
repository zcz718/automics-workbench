"""Public-study search and quantitative analysis backend (standard library only).

Source: the NCBI GEO curated DataSets (GDS) catalogue.
  * Search: Entrez ESearch + ESummary, db=gds.
  * Data:   one fixed official GDS SOFT file per request, on demand.

Everything reported comes from those responses. Values are descriptive
deposited expression signals. Nothing here estimates significance, risk or
clinical meaning, and nothing is pooled across studies.

The network is reached only through an injectable transport:
    transport(url: str, max_bytes: int, timeout: float) -> bytes
so tests can run offline.
"""
from __future__ import annotations

import array
import collections
import hashlib
import json
import math
import re
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from dataclasses import dataclass

EUTILS_HOST = "eutils.ncbi.nlm.nih.gov"
FTP_HOST = "ftp.ncbi.nlm.nih.gov"
ESEARCH_PATH = "/entrez/eutils/esearch.fcgi"
ESUMMARY_PATH = "/entrez/eutils/esummary.fcgi"
EFETCH_PATH = "/entrez/eutils/efetch.fcgi"
ESEARCH_URL = "https://%s%s" % (EUTILS_HOST, ESEARCH_PATH)
ESUMMARY_URL = "https://%s%s" % (EUTILS_HOST, ESUMMARY_PATH)
EFETCH_URL = "https://%s%s" % (EUTILS_HOST, EFETCH_PATH)

PMID_RE = re.compile(r"[1-9][0-9]{0,9}")
EXCERPT_MAX_WORDS = 25
# Subset types that name a person/donor. Used only for an explicitly requested paired design.
_PAIRING_FACTORS = frozenset(["individual", "patient", "subject", "donor"])
_TRANSFORM_RE = re.compile(r"\b(log\s*[0-9]*|ln|z-?score|ratio|rank|quantile|percentile)\b", re.I)

ACCESSION_RE = re.compile(r"GDS[1-9][0-9]{0,6}")
_FTP_PATH_RE = re.compile(r"/geo/datasets/GDS(?:[1-9][0-9]*)?nnn/GDS[1-9][0-9]*/soft/GDS[1-9][0-9]*\.soft\.gz")
_GSM_RE = re.compile(r"GSM[0-9]+")
_NUMBER_RE = re.compile(r"[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")
_CTRL_RE = re.compile(r"[\x00-\x1f\x7f]")
_MISSING_TEXT = frozenset(["", "null", "na", "n/a", "nan", "none", "."])

NAN = float("nan")


@dataclass(frozen=True)
class Limits:
    request_timeout: float = 20.0       # per small API request, seconds
    download_deadline: float = 90.0     # whole data download, seconds
    max_json_bytes: int = 4 * 1024 * 1024
    max_compressed: int = 40 * 1024 * 1024
    max_expanded: int = 200 * 1024 * 1024
    max_line: int = 4 * 1024 * 1024
    max_rows: int = 150_000
    max_cells: int = 6_000_000
    search_retmax: int = 30
    query_min: int = 2
    query_max: int = 200
    field_max: int = 64
    search_ttl: float = 600.0
    search_cache_entries: int = 64
    matrix_ttl: float = 1800.0
    matrix_cache_entries: int = 2       # parsed matrices kept in RAM
    upstream_concurrency: int = 2


# --------------------------------------------------------------------------
# Errors
# --------------------------------------------------------------------------
class ApiError(Exception):
    def __init__(self, status, message, code=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code

    def to_json(self):
        body = {"error": self.message}
        if self.code:
            body["code"] = self.code
        return body


class UpstreamError(Exception):
    """Transport-level failure."""


class UpstreamHTTPError(UpstreamError):
    def __init__(self, status):
        super().__init__("HTTP %s" % status)
        self.status = status


class UpstreamTimeout(UpstreamError):
    pass


class UpstreamTooLarge(UpstreamError):
    pass


# --------------------------------------------------------------------------
# Fixed endpoints
# --------------------------------------------------------------------------
def check_url(url):
    """Only the fixed official HTTPS endpoints may be requested."""
    p = urllib.parse.urlsplit(url)
    try:
        port = p.port
    except ValueError:
        raise ValueError("address not allowed")
    if p.scheme != "https" or p.username or p.password or port not in (None, 443):
        raise ValueError("address not allowed")
    if p.hostname == EUTILS_HOST and p.path in (ESEARCH_PATH, ESUMMARY_PATH, EFETCH_PATH):
        return url
    if p.hostname == FTP_HOST and not p.query and _FTP_PATH_RE.fullmatch(p.path):
        return url
    raise ValueError("address not allowed")


def data_url(accession):
    """Official SOFT download for a GDS accession (GDS507 -> .../GDSnnn/GDS507/...)."""
    if not ACCESSION_RE.fullmatch(accession):
        raise ValueError("bad accession")
    n = int(accession[3:])
    stub = "GDS%snnn" % (str(n // 1000) if n >= 1000 else "")
    return "https://%s/geo/datasets/%s/%s/soft/%s.soft.gz" % (FTP_HOST, stub, accession, accession)


def study_url(accession):
    return "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=%s" % accession


def paper_url(pmid):
    return "https://pubmed.ncbi.nlm.nih.gov/%s/" % pmid


# --------------------------------------------------------------------------
# Real transport
# --------------------------------------------------------------------------
class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        try:
            check_url(newurl)
        except ValueError:
            raise urllib.error.HTTPError(newurl, code, "redirect to a disallowed address", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class HttpsTransport:
    """Bounded HTTPS GET to the fixed NCBI hosts. Polite rate limit for E-utilities."""

    def __init__(self, user_agent="AutomicsWorkbench/1.0 (local research tool)", min_interval=0.4):
        self._opener = urllib.request.build_opener(_SafeRedirect)
        self._agent = user_agent
        self._min_interval = min_interval
        self._lock = threading.Lock()
        self._last = 0.0

    def _pace(self):
        with self._lock:
            wait = self._last + self._min_interval - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            self._last = time.monotonic()

    def __call__(self, url, max_bytes, timeout):
        check_url(url)
        if urllib.parse.urlsplit(url).hostname == EUTILS_HOST:
            self._pace()
        deadline = time.monotonic() + timeout
        req = urllib.request.Request(url, headers={"User-Agent": self._agent, "Accept-Encoding": "identity"})
        try:
            with self._opener.open(req, timeout=min(timeout, 20.0)) as resp:
                length = resp.headers.get("Content-Length")
                if length and length.isdigit() and int(length) > max_bytes:
                    raise UpstreamTooLarge("declared size exceeds limit")
                chunks, total = [], 0
                while True:
                    if time.monotonic() > deadline:
                        raise UpstreamTimeout("download deadline passed")
                    chunk = resp.read(min(65536, max_bytes + 1 - total))
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > max_bytes:
                        raise UpstreamTooLarge("size exceeds limit")
                    chunks.append(chunk)
                return b"".join(chunks)
        except UpstreamError:
            raise
        except urllib.error.HTTPError as exc:
            raise UpstreamHTTPError(exc.code)
        except (socket.timeout, TimeoutError):
            raise UpstreamTimeout("timed out")
        except urllib.error.URLError as exc:
            if isinstance(exc.reason, (socket.timeout, TimeoutError)):
                raise UpstreamTimeout("timed out")
            raise UpstreamError("connection failed")
        except OSError:
            raise UpstreamError("connection failed")


# --------------------------------------------------------------------------
# Small TTL cache
# --------------------------------------------------------------------------
class TTLCache:
    def __init__(self, max_entries, ttl, clock=time.time):
        self._d = collections.OrderedDict()
        self._max, self._ttl, self._clock = max_entries, ttl, clock
        self._lock = threading.Lock()

    def get(self, key):
        with self._lock:
            item = self._d.get(key)
            if item is None:
                return None
            stamp, value = item
            if self._clock() - stamp > self._ttl:
                del self._d[key]
                return None
            self._d.move_to_end(key)
            return value

    def put(self, key, value):
        with self._lock:
            self._d[key] = (self._clock(), value)
            self._d.move_to_end(key)
            while len(self._d) > self._max:
                self._d.popitem(last=False)


# --------------------------------------------------------------------------
# Input cleaning
# --------------------------------------------------------------------------
def clean_query(q, limits):
    if q is None:
        raise ApiError(400, "Enter a study topic or a GDS accession.", "empty_query")
    q = _CTRL_RE.sub(" ", q)
    q = re.sub(r"[()\[\]\"]", " ", q)
    q = " ".join(q.split())
    if not q:
        raise ApiError(400, "Enter a study topic or a GDS accession.", "empty_query")
    if len(q) < limits.query_min:
        raise ApiError(400, "That topic is too short. Use at least %d characters." % limits.query_min, "query_too_short")
    if len(q) > limits.query_max:
        raise ApiError(400, "That topic is too long. Use at most %d characters." % limits.query_max, "query_too_long")
    return q


ORGANISM_SCOPES = {"human": "Homo sapiens", "homo sapiens": "Homo sapiens",
                   "mouse": "Mus musculus", "mus musculus": "Mus musculus"}
_ORGANISM_BROAD = frozenset(["", "unknown", "any", "all"])


def canonical_organism(value):
    """Allowlisted organism scope. None (absent, blank, unknown, any) keeps the search broad.
    Anything else that is not human or mouse is refused, so visitor text never reaches the GEO query."""
    if value is None:
        return None
    key = " ".join(str(value).split()).casefold()
    if key in _ORGANISM_BROAD:
        return None
    if key in ORGANISM_SCOPES:
        return ORGANISM_SCOPES[key]
    raise ApiError(400, "Unsupported organism. Use human, mouse or unknown.", "bad_parameter")


def clean_token(value, name, limits, required=True):
    if value is None or not value.strip():
        if required:
            raise ApiError(400, "Missing required parameter: %s." % name, "missing_parameter")
        return None
    value = value.strip()
    if _CTRL_RE.search(value) or len(value) > limits.field_max:
        raise ApiError(400, "Invalid value for %s." % name, "bad_parameter")
    return value


def normalise_accession(value, limits):
    value = clean_token(value, "accession", limits).upper()
    if not ACCESSION_RE.fullmatch(value):
        raise ApiError(400, "Accession must look like GDS507 (a curated GEO DataSet).", "bad_accession")
    return value


# --------------------------------------------------------------------------
# SOFT parsing
# --------------------------------------------------------------------------
def parse_value(text):
    """Return a finite float or NAN. Null, blank, non-numeric and non-finite are missing."""
    t = text.strip()
    if t.casefold() in _MISSING_TEXT or not _NUMBER_RE.fullmatch(t):
        return NAN
    try:
        v = float(t)
    except (ValueError, OverflowError):
        return NAN
    return v if math.isfinite(v) else NAN


def assay_supported(dataset_type):
    """This recipe supports array-based expression tables only."""
    if not dataset_type:
        return False
    for part in re.split(r"[;,]", dataset_type):
        t = part.strip().casefold()
        if "expression profiling by array" in t or "expression array-based profiling" in t:
            return True
    return False


def iter_gz_lines(raw, max_expanded, max_line):
    """Stream decoded lines from gzip bytes, bounding the expanded size."""
    d = zlib.decompressobj(16 + zlib.MAX_WBITS)
    total = 0
    tail = b""
    view = memoryview(raw)
    try:
        for start in range(0, len(view), 65536):
            buf = bytes(view[start:start + 65536])
            while True:
                out = d.decompress(buf, 1 << 20)
                total += len(out)
                if total > max_expanded:
                    raise ApiError(422, "The data file is too large once expanded; it was not loaded.", "file_too_large")
                if out:
                    pieces = (tail + out).split(b"\n")
                    tail = pieces.pop()
                    # Both completed and unfinished lines are bounded.
                    if len(tail) > max_line or any(len(p) > max_line for p in pieces):
                        raise ApiError(422, "The data file has an over-long line and was not loaded.", "unsupported_data")
                    for piece in pieces:
                        yield piece.decode("utf-8", "replace").rstrip("\r")
                buf = d.unconsumed_tail
                if d.eof or (not buf and len(out) < (1 << 20)):
                    break
            if d.eof:
                break
    except zlib.error:
        raise ApiError(422, "The downloaded data file is not valid gzip.", "unsupported_data")
    if not d.eof:
        raise ApiError(422, "The downloaded data file is truncated.", "unsupported_data")
    if tail:
        yield tail.decode("utf-8", "replace").rstrip("\r")


class Group:
    __slots__ = ("id", "factor", "label", "columns", "sample_ids", "declared", "overlaps")

    def __init__(self, gid, factor, label, columns, sample_ids, declared):
        self.id, self.factor, self.label = gid, factor, label
        self.columns, self.sample_ids, self.declared = columns, sample_ids, declared
        self.overlaps = []


class ParsedStudy:
    pass


def parse_soft(lines, accession, limits):
    meta = {}
    pubmed_ids = []
    subsets = []
    current = None
    section = None
    in_table = False
    table_seen = False
    header = None
    sample_cols = []
    ids, identifiers, rows = [], [], []
    malformed = 0
    nonnumeric = 0
    cells = 0

    for line in lines:
        if in_table:
            if line.startswith("!dataset_table_end"):
                in_table = False
                continue
            if not line.strip():
                continue
            parts = line.split("\t")
            if header is None:
                header = [c.strip() for c in parts]
                if len(header) < 3 or header[0] != "ID_REF" or header[1] != "IDENTIFIER":
                    raise ApiError(422, "The data table does not have ID_REF and IDENTIFIER columns.", "unsupported_data")
                sample_cols = [(i, c) for i, c in enumerate(header) if i >= 2 and _GSM_RE.fullmatch(c)]
                names = [c for _, c in sample_cols]
                if not names or len(set(names)) != len(names):
                    raise ApiError(422, "The data table has no usable, unique sample columns.", "unsupported_data")
                continue
            if len(parts) < len(header) or not parts[0].strip():
                malformed += 1
                continue
            if len(rows) >= limits.max_rows or cells + len(sample_cols) > limits.max_cells:
                raise ApiError(422, "The data table is too large; it was not loaded.", "file_too_large")
            vals = array.array("d")
            for i, _ in sample_cols:
                v = parse_value(parts[i])
                if math.isnan(v) and parts[i].strip().casefold() not in _MISSING_TEXT:
                    nonnumeric += 1
                vals.append(v)
            cells += len(sample_cols)
            ids.append(parts[0].strip())
            identifiers.append(parts[1].strip())
            rows.append(vals)
            continue

        if line.startswith("^"):
            kind, _, name = line[1:].partition("=")
            kind, name = kind.strip().upper(), name.strip()
            section = kind
            current = None
            if kind == "SUBSET":
                current = {"name": name, "sample_ids": []}
                subsets.append(current)
            elif kind == "DATASET" and name != accession:
                raise ApiError(422, "The data file describes a different dataset than requested.", "unsupported_data")
            continue
        if line.startswith("!dataset_table_begin"):
            in_table = True
            table_seen = True
            header = None
            continue
        if line.startswith("!"):
            key, _, val = line[1:].partition("=")
            key, val = key.strip().casefold(), val.strip()
            if section == "SUBSET" and current is not None:
                if key == "subset_sample_id":
                    current["sample_ids"].extend(s.strip() for s in val.split(",") if s.strip())
                else:
                    current.setdefault(key, val)
            elif section == "DATASET":
                if key == "dataset_pubmed_id":
                    for token in val.split(","):
                        token = token.strip()
                        if PMID_RE.fullmatch(token) and token not in pubmed_ids:
                            pubmed_ids.append(token)
                meta.setdefault(key, val)

    if not table_seen or header is None or not rows:
        raise ApiError(404, "This study's download has no expression data table.", "matrix_missing")

    col_of = {name: k for k, (_, name) in enumerate(sample_cols)}
    groups, seen_ids, skipped = [], set(), 0
    for sub in subsets:
        factor = sub.get("subset_type", "").strip()
        label = sub.get("subset_description", "").strip()
        gid = sub["name"]
        if not factor or not label or not gid or gid in seen_ids or not sub["sample_ids"]:
            skipped += 1
            continue
        seen_ids.add(gid)
        declared, seen = [], set()
        for s in sub["sample_ids"]:
            s = s.upper()
            if s not in seen:
                seen.add(s)
                declared.append(s)
        present = [s for s in declared if s in col_of]
        groups.append(Group(gid, factor, label, [col_of[s] for s in present], present, len(declared)))
    for g in groups:
        mine = set(g.sample_ids)
        g.overlaps = [o.id for o in groups if o is not g and o.factor == g.factor and mine & set(o.sample_ids)]

    by_gene = {}
    by_id = collections.defaultdict(list)
    for i, (rid, ident) in enumerate(zip(ids, identifiers)):
        by_id[rid].append(i)
        if ident and ident.casefold() not in _MISSING_TEXT:
            by_gene.setdefault(ident.casefold(), []).append(i)

    p = ParsedStudy()
    p.meta = meta
    p.pubmed_ids = pubmed_ids
    p.sample_names = [c for _, c in sample_cols]
    p.ids, p.identifiers, p.rows = ids, identifiers, rows
    p.by_gene, p.by_id = by_gene, dict(by_id)
    p.groups = groups
    p.groups_by_id = {g.id: g for g in groups}
    p.skipped_subsets = skipped
    p.malformed_rows = malformed
    p.nonnumeric_cells = nonnumeric
    return p


def parse_soft_gz(raw, accession, limits):
    return parse_soft(iter_gz_lines(raw, limits.max_expanded, limits.max_line), accession, limits)


# --------------------------------------------------------------------------
# Backend
# --------------------------------------------------------------------------
def _iso(ts):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ts))


# --------------------------------------------------------------------------
# PubMed record (EFetch XML)
# --------------------------------------------------------------------------
CITATION_NOTE = ("Published context, taken from PubMed: any abstract text is quoted from the authors. The selected comparison "
                 "was computed by this app from the deposited GEO data file.")
_SENTENCE_SPLIT = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9])")


def _citation_unavailable(pmid, why):
    return {"title": None, "year": None, "source": None, "pmid": pmid, "url": paper_url(pmid), "excerpt": None,
            "excerptSection": None, "status": "unavailable", "message": why + " The paper link still works.",
            "note": CITATION_NOTE}


def _text(el):
    return " ".join("".join(el.itertext()).split())


_ABBREVIATION_END = re.compile(r"(?:\b(?i:e\.g|i\.e|vs|et al|etc|approx|ca|cf|fig|figs|no|dr|st)|\b[A-Z])\.$")


def _sentences(text):
    """Split on sentence ends, but not after common abbreviations or single initials."""
    out = []
    for piece in _SENTENCE_SPLIT.split(text):
        if out and _ABBREVIATION_END.search(out[-1]):
            out[-1] += " " + piece
        else:
            out.append(piece)
    return out


def short_excerpt(text, max_words=EXCERPT_MAX_WORDS):
    """Leading complete sentence(s) of one abstract section, at most max_words words, verbatim.

    Returns None when even the first sentence is longer than max_words. A sentence is never cut,
    so a negation or qualifier inside it is never lost.
    """
    text = " ".join((text or "").split())
    if not text:
        return None
    taken = []
    for sentence in _sentences(text):
        if len(" ".join(taken + [sentence]).split()) > max_words:
            break
        taken.append(sentence)
    return " ".join(taken) or None


_KIND_RANK = {"objective": 0, "methods": 1, "results": 2}
_LABEL_KINDS = (("background", "background"), ("introduction", "background"), ("context", "background"),
                ("objective", "objective"), ("aim", "objective"), ("purpose", "objective"), ("goal", "objective"),
                ("method", "methods"), ("design", "methods"), ("material", "methods"), ("setting", "methods"),
                ("result", "results"), ("finding", "results"), ("conclusion", "conclusions"))


def _section_kind(label, nlm_category):
    """'background', 'objective', 'methods', 'results', 'conclusions', 'other' (labelled but unrecognised),
    or None for an unlabelled section. PubMed's NlmCategory is used first, then the author's Label."""
    cat = (nlm_category or "").strip().lower()
    if cat in ("background", "objective", "methods", "results", "conclusions"):
        return cat
    low = (label or "").strip().lower()
    for prefix, kind in _LABEL_KINDS:
        if low.startswith(prefix):
            return kind
    return "other" if low or cat else None


def parse_pubmed_xml(raw, pmid):
    """Parse EFetch XML. Only the article whose own PMID equals the requested one is used."""
    import xml.etree.ElementTree as ET
    if b"<!ENTITY" in raw:
        return _citation_unavailable(pmid, "PubMed returned a record that was not read.")
    try:
        root = ET.fromstring(raw)
    except (ET.ParseError, ValueError):
        return _citation_unavailable(pmid, "PubMed returned a record that could not be read.")
    article = None
    for item in root.iter("PubmedArticle"):
        node = item.find("MedlineCitation/PMID")
        if node is not None and (node.text or "").strip() == pmid:
            article = item
            break
    if article is None:
        return _citation_unavailable(pmid, "PubMed returned no record for this PMID.")
    art = article.find("MedlineCitation/Article")
    title = _text(art.find("ArticleTitle")) if art is not None and art.find("ArticleTitle") is not None else ""
    if not title:
        return _citation_unavailable(pmid, "PubMed's record for this PMID has no readable title.")
    year = None
    if art is not None:
        pd = art.find("Journal/JournalIssue/PubDate")
        if pd is not None:
            y = pd.findtext("Year") or ""
            if not re.fullmatch(r"[0-9]{4}", y.strip()):
                m = re.search(r"\b(1[5-9][0-9]{2}|20[0-9]{2})\b", pd.findtext("MedlineDate") or "")
                y = m.group(1) if m else ""
            year = int(y) if y.strip() else None
        if year is None:
            y = (art.findtext("ArticleDate/Year") or "").strip()
            year = int(y) if re.fullmatch(r"[0-9]{4}", y) else None
    source = None
    if art is not None:
        source = (art.findtext("Journal/ISOAbbreviation") or art.findtext("Journal/Title") or "").strip() or None
    sections = []
    if art is not None:
        for el in art.findall("Abstract/AbstractText"):
            # Sub/superscripts would change meaning if flattened, so such sections are not quoted.
            quotable = el.find(".//sub") is None and el.find(".//sup") is None
            label = (el.get("Label") or "").strip() or None
            sections.append((label, _text(el), quotable, _section_kind(label, el.get("NlmCategory"))))
    out = {"title": title, "year": year, "source": source, "pmid": pmid, "url": paper_url(pmid), "note": CITATION_NOTE,
           "excerpt": None, "excerptSection": None}
    usable = [s for s in sections if s[1] and s[2]]
    structured = any(s[3] is not None for s in sections)
    if structured:
        # Background says why the study was done, not what it did or found. Prefer objective, methods, results.
        candidates = sorted((s for s in usable if s[3] != "background"), key=lambda s: _KIND_RANK.get(s[3], len(_KIND_RANK)))
    else:
        candidates = usable
    quoted = next(((l or (k or "").upper() or None, ex) for l, t, _, k in candidates for ex in [short_excerpt(t)] if ex), None)
    if quoted:
        out.update(status="available", excerpt=quoted[1], excerptSection=quoted[0],
                   message="Short quotation from the abstract as published in PubMed (PMID %s)." % pmid)
    elif candidates:
        out.update(status="no_short_excerpt",
                   message="This paper has an abstract, but its sentences are too long to quote whole here. "
                           "Read it at PubMed.")
    elif usable and not any(s[1] and not s[2] and s[3] != "background" for s in sections):
        out.update(status="no_short_excerpt",
                   message="The abstract's quotable text is background only, so no quotation is shown. Read it at PubMed.")
    elif any(s[1] for s in sections):
        out.update(status="available", message="The abstract has notation that cannot be quoted safely here. Read it at PubMed.")
    else:
        out.update(status="no_abstract", message="PubMed has no abstract for this paper. The title is shown.")
    return out


class Backend:
    def __init__(self, transport=None, limits=None, clock=time.time):
        self.limits = limits or Limits()
        self._transport = transport or HttpsTransport()
        self._clock = clock
        self._slots = threading.BoundedSemaphore(self.limits.upstream_concurrency)
        self._search_cache = TTLCache(self.limits.search_cache_entries, self.limits.search_ttl, clock)
        self._summary_cache = TTLCache(self.limits.search_cache_entries * 4, self.limits.search_ttl, clock)
        self._matrix_cache = TTLCache(self.limits.matrix_cache_entries, self.limits.matrix_ttl, clock)
        self._paper_cache = TTLCache(self.limits.search_cache_entries, self.limits.matrix_ttl, clock)
        self._paper_fail_cache = TTLCache(self.limits.search_cache_entries, 30.0, clock)
        self._matrix_lock = threading.Lock()

    # ---- published context (PubMed) -----------------------------------------
    def citation(self, pmid):
        """Bibliographic context for one PMID from NCBI EFetch. Never raises for upstream trouble:
        the GEO arithmetic stays available and the status says what is missing."""
        if not PMID_RE.fullmatch(str(pmid)):
            raise ApiError(500, "Internal error: bad PMID.", "internal_error")
        pmid = str(pmid)
        hit = self._paper_cache.get(pmid) or self._paper_fail_cache.get(pmid)
        if hit is not None:
            return dict(hit)
        try:
            raw = self._fetch(EFETCH_URL + "?" + urllib.parse.urlencode(
                [("db", "pubmed"), ("id", pmid), ("retmode", "xml"), ("rettype", "abstract")]),
                self.limits.max_json_bytes, self.limits.request_timeout)
        except ApiError:
            out = _citation_unavailable(pmid, "PubMed could not be reached just now, so the paper's title and abstract are missing.")
            self._paper_fail_cache.put(pmid, out)
            return dict(out)
        out = parse_pubmed_xml(raw, pmid)
        (self._paper_fail_cache if out["status"] == "unavailable" else self._paper_cache).put(pmid, out)
        return dict(out)

    def _paper_block(self, m):
        """Citation for the primary paper plus links for every verified and unverified association."""
        c = self.citation(m.paper_pmid)
        others = [p for p in m.verified_pmids if p != m.paper_pmid]
        c["primary"] = True
        c["linkedPaperCount"] = len(m.verified_pmids)
        if others:
            c["note"] += (" This dataset is linked to %d papers. Only the first is shown, and the deposit does not say which "
                          "paper reports which measurement." % len(m.verified_pmids))
        return {
            "citation": c,
            "pubmedIds": list(m.verified_pmids),
            "papers": [{"pmid": p, "url": paper_url(p), "primary": p == m.paper_pmid} for p in m.verified_pmids],
            "unverifiedPubmedIds": list(m.unverified_pmids),
            "unverifiedPapers": [{"pmid": p, "url": paper_url(p)} for p in m.unverified_pmids],
            "paperBasis": m.paper_basis,
        }

    # ---- upstream -------------------------------------------------------
    def _fetch(self, url, max_bytes, timeout, matrix=False):
        try:
            check_url(url)
        except ValueError:
            raise ApiError(500, "Internal error: address not allowed.", "internal_error")
        with self._slots:
            try:
                raw = self._transport(url, max_bytes, timeout)
            except UpstreamTooLarge:
                if matrix:
                    raise ApiError(422, "The study's data file is too large to load here.", "file_too_large")
                raise ApiError(502, "NCBI returned an unexpectedly large response.", "upstream_error")
            except UpstreamHTTPError as exc:
                if matrix and exc.status == 404:
                    raise ApiError(404, "This study has no downloadable data file at the official address.", "matrix_missing")
                raise ApiError(502, "NCBI answered with an error (HTTP %s). Try again later." % exc.status, "upstream_error")
            except UpstreamTimeout:
                raise ApiError(504, "NCBI did not answer in time. Try again later.", "upstream_timeout")
            except UpstreamError:
                raise ApiError(502, "Could not reach NCBI. Try again later.", "upstream_error")
        if not isinstance(raw, (bytes, bytearray)):
            raise ApiError(502, "NCBI returned an unreadable response.", "upstream_error")
        if len(raw) > max_bytes:
            if matrix:
                raise ApiError(422, "The study's data file is too large to load here.", "file_too_large")
            raise ApiError(502, "NCBI returned an unexpectedly large response.", "upstream_error")
        return bytes(raw)

    def _json(self, base, params):
        url = base + "?" + urllib.parse.urlencode(params)
        raw = self._fetch(url, self.limits.max_json_bytes, self.limits.request_timeout)
        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ApiError(502, "NCBI returned a response that could not be read.", "upstream_error")
        if not isinstance(data, dict) or "ERROR" in data:
            raise ApiError(502, "NCBI reported an error for this request.", "upstream_error")
        return data

    def _esearch(self, topic, organism=None):
        if organism:
            # organism is one of ORGANISM_SCOPES' canonical names, never visitor text.
            term = '(%s) AND "%s"[Organism] AND gds[Entry Type]' % (topic, organism)
        else:
            term = "(%s) AND gds[Entry Type]" % topic
        key = (term, self.limits.search_retmax)
        hit = self._search_cache.get(key)
        if hit is not None:
            return hit
        data = self._json(ESEARCH_URL, [("db", "gds"), ("term", term), ("retmode", "json"),
                                        ("retmax", str(self.limits.search_retmax))])
        res = data.get("esearchresult")
        if not isinstance(res, dict) or "ERROR" in res or not isinstance(res.get("idlist"), list):
            raise ApiError(502, "NCBI returned a search result that could not be read.", "upstream_error")
        ids = [str(i) for i in res["idlist"] if re.fullmatch(r"[0-9]{1,12}", str(i))]
        try:
            total = int(res.get("count", len(ids)))
        except (TypeError, ValueError):
            total = len(ids)
        out = (ids, max(total, len(ids)))
        self._search_cache.put(key, out)
        return out

    def _esummary(self, ids):
        if not ids:
            return {}
        key = tuple(ids)
        hit = self._summary_cache.get(key)
        if hit is not None:
            return hit
        data = self._json(ESUMMARY_URL, [("db", "gds"), ("id", ",".join(ids)), ("retmode", "json")])
        result = data.get("result")
        if not isinstance(result, dict):
            raise ApiError(502, "NCBI returned summaries that could not be read.", "upstream_error")
        self._summary_cache.put(key, result)
        return result

    # ---- classification ---------------------------------------------------
    @staticmethod
    def _classify(doc):
        """Return (study_dict, None) or (None, reason). Reasons: notCuratedDataset, unreadable, noPaper."""
        if not isinstance(doc, dict):
            return None, "unreadable"
        acc = str(doc.get("accession", "")).strip().upper()
        if not ACCESSION_RE.fullmatch(acc) or str(doc.get("entrytype", "")).strip().upper() != "GDS":
            return None, "notCuratedDataset"
        title = str(doc.get("title", "")).strip()
        if not title:
            return None, "unreadable"
        raw_p = doc.get("pubmedids") or []
        if isinstance(raw_p, (str, int)):
            raw_p = [raw_p]
        pmids = []
        for p in raw_p if isinstance(raw_p, list) else []:
            p = str(p).strip()
            if re.fullmatch(r"[1-9][0-9]{0,9}", p) and p not in pmids:
                pmids.append(p)
        try:
            count = int(str(doc.get("n_samples")).strip())
            count = count if count >= 0 else None
        except (TypeError, ValueError):
            count = None
        gdstype = str(doc.get("gdstype", "")).strip()
        gse, gpl = str(doc.get("gse", "")).strip(), str(doc.get("gpl", "")).strip()
        study = {
            "accession": acc,
            "title": title,
            "summary": str(doc.get("summary", "")).strip()[:2000],
            "organism": str(doc.get("taxon", "")).strip(),
            "sampleCount": count,
            "pubmedIds": pmids,
            "assay": gdstype or None,
            "analysisSupported": assay_supported(gdstype) if gdstype else None,
            "seriesAccession": ("GSE" + gse) if gse.isdigit() else (gse or None),
            "platform": ("GPL" + gpl) if gpl.isdigit() else (gpl or None),
            "studyUrl": study_url(acc),
        }
        if not pmids:
            return study, "noPaper"
        study["paperUrl"] = paper_url(pmids[0])
        return study, None

    # ---- public operations ------------------------------------------------
    def search(self, q, organism=None):
        q = clean_query(q, self.limits)
        scope = canonical_organism(organism)
        exact = q.upper() if ACCESSION_RE.fullmatch(q.upper()) else None
        ids, total = self._esearch(exact or q, scope)
        docs = self._esummary(ids)
        studies, omitted = [], {"noPaper": 0, "notCuratedDataset": 0, "unreadable": 0}
        for uid in ids:
            study, reason = self._classify(docs.get(uid))
            if exact and (study is None or study["accession"] != exact):
                continue
            if reason:
                omitted[reason] += 1
                continue
            study = dict(study)
            if study["analysisSupported"] is False:
                study["unsupportedReason"] = ("This recipe compares array-based expression tables only; this study's assay is: %s."
                                              % study["assay"])
            studies.append(study)
        left = sum(omitted.values())
        out = {"query": q, "studies": studies, "total": total, "returned": len(studies), "omitted": omitted}
        if scope:
            out["scope"] = {"organism": scope}
        if not studies:
            out["status"] = "empty"
            out["refine"] = True
            out["message"] = ("No curated GEO DataSet with a linked paper matched \"%s\"%s%s. "
                              "Try other words, a tissue, condition or organism, or a GDS accession."
                              % (q, " for %s" % scope if scope else "",
                                 " (%d match(es) left out: %s)" % (left, _omit_text(omitted)) if left else ""))
        else:
            out["status"] = "ok"
            out["refine"] = total > len(ids)
            parts = []
            if total > len(ids):
                parts.append("Showing the first %d of %d matching curated datasets. Add words such as organism, tissue or condition to refine."
                             % (len(ids), total))
            if left:
                parts.append("%d match(es) left out: %s." % (left, _omit_text(omitted)))
            if parts:
                out["message"] = " ".join(parts)
        return out

    def study_meta(self, accession):
        acc = normalise_accession(accession, self.limits)
        ids, _ = self._esearch(acc)
        docs = self._esummary(ids)
        for uid in ids:
            doc = docs.get(uid)
            if isinstance(doc, dict) and str(doc.get("accession", "")).strip().upper() == acc:
                study, reason = self._classify(doc)
                if reason == "notCuratedDataset" or study is None:
                    break
                if reason == "noPaper":
                    raise ApiError(422, "%s has no linked PubMed paper, so it is not offered as a published study." % acc, "no_paper")
                return study
        raise ApiError(404, "No curated GEO DataSet %s was found." % acc, "study_not_found")

    def matrix(self, meta):
        acc = meta["accession"]
        hit = self._matrix_cache.get(acc)
        if hit is not None:
            return hit
        with self._matrix_lock:
            hit = self._matrix_cache.get(acc)
            if hit is not None:
                return hit
            url = data_url(acc)
            raw = self._fetch(url, self.limits.max_compressed, self.limits.download_deadline, matrix=True)
            parsed = parse_soft_gz(raw, acc, self.limits)
            dtype = parsed.meta.get("dataset_type", "")
            if not assay_supported(dtype):
                raise ApiError(422, "This recipe compares array-based expression tables only; this study's assay is: %s."
                               % (dtype or "not stated"), "unsupported_data")
            soft_ids = list(parsed.pubmed_ids)
            if soft_ids:
                verified = [p for p in soft_ids if p in meta["pubmedIds"]]
                if not verified:
                    raise ApiError(422, "The data file and the catalogue disagree about the linked paper; the study was not used.", "paper_mismatch")
            else:
                verified = list(meta["pubmedIds"])
            parsed.sha256 = hashlib.sha256(raw).hexdigest()
            parsed.compressed_bytes = len(raw)
            parsed.url = url
            parsed.downloaded_at = _iso(self._clock())
            parsed.verified_pmids = verified
            parsed.paper_pmid = verified[0]
            # Linked by only one of the two sources: shown as links, never attributed.
            parsed.unverified_pmids = [p for p in soft_ids if p not in verified] + \
                                      [p for p in meta["pubmedIds"] if soft_ids and p not in soft_ids]
            parsed.paper_basis = "data file and catalogue agree" if soft_ids else "catalogue only (the data file names no paper)"
            self._matrix_cache.put(acc, parsed)
            return parsed

    def _common(self, meta, m):
        value_type = m.meta.get("dataset_value_type", "").strip()
        transform = value_type if value_type and _TRANSFORM_RE.search(value_type) else None
        scale = "deposited array signal" + (" (source-reported transform: %s)" % transform if transform else "")
        out = {
            "accession": meta["accession"],
            "title": meta["title"],
            "organism": meta["organism"],
            "sampleCount": meta["sampleCount"],
            "paperUrl": paper_url(m.paper_pmid),
            "studyUrl": meta["studyUrl"],
            "dataUrl": m.url,
            "sha256": m.sha256,
            "hashed": {"what": "the compressed %s.soft.gz file exactly as downloaded" % meta["accession"],
                       "algorithm": "SHA-256", "bytes": m.compressed_bytes},
            "valueType": value_type or None,
            "valueTransform": transform,
            "units": scale,
            "unitsNote": ("valueType is GEO's own wording for this deposit, copied unchanged. For an array study it is not a "
                          "physical unit and not a sequencing read count. Scale and normalisation are not inferred."),
            "dataVersion": {"source": "NCBI GEO DataSet SOFT file",
                            "updateDate": m.meta.get("dataset_update_date") or None,
                            "downloadedAt": m.downloaded_at},
        }
        out.update(self._paper_block(m))
        return out

    def study(self, accession):
        meta = self.study_meta(accession)
        m = self.matrix(meta)
        out = self._common(meta, m)
        out.update({
            "summary": meta["summary"],
            "assay": m.meta.get("dataset_type") or meta["assay"],
            "platform": m.meta.get("dataset_platform") or meta["platform"],
            "seriesAccession": meta["seriesAccession"],
            "tableSampleCount": len(m.sample_names),
            "rowCount": len(m.ids),
            "groups": [{"id": g.id, "factor": g.factor, "label": g.label, "n": len(g.sample_ids),
                        "declared": g.declared, "overlaps": list(g.overlaps)} for g in m.groups],
            "omittedGroups": m.skipped_subsets,
            "omittedRows": m.malformed_rows,
            "note": "Groups are the deposit's own sample subsets. Sample titles are not used to make groups.",
        })
        return out

    def probes(self, accession, gene):
        gene = clean_token(gene, "gene", self.limits)
        meta = self.study_meta(accession)
        m = self.matrix(meta)
        idx = m.by_gene.get(gene.casefold(), [])
        probes = [{"id": m.ids[i], "gene": m.identifiers[i]} for i in idx]
        out = {"accession": meta["accession"], "gene": probes[0]["gene"] if probes else gene,
               "probes": probes, "count": len(probes), "selectionRequired": len(probes) > 1}
        if not probes:
            out["status"] = "empty"
            out["message"] = "No probe in %s is labelled exactly \"%s\"." % (meta["accession"], gene)
        elif len(probes) > 1:
            out["message"] = "%d probes carry this label. Choose one." % len(probes)
        return out

    def compare(self, accession, gene, probe, a, b, design=None):
        lim = self.limits
        gene = clean_token(gene, "gene", lim)
        probe = clean_token(probe, "probe", lim, required=False)
        a = clean_token(a, "a", lim)
        b = clean_token(b, "b", lim)
        design = (clean_token(design, "design", lim, required=False) or "unpaired").casefold()
        if design not in ("paired", "unpaired"):
            raise ApiError(400, "Invalid value for design.", "bad_parameter")
        meta = self.study_meta(accession)
        m = self.matrix(meta)

        ga, gb = m.groups_by_id.get(a), m.groups_by_id.get(b)
        if ga is None or gb is None:
            raise ApiError(404, "Group %s not found in %s." % (a if ga is None else b, meta["accession"]), "group_not_found")
        if ga.id == gb.id:
            raise ApiError(400, "Choose two different groups.", "same_group")
        if ga.factor != gb.factor:
            raise ApiError(422, "These groups come from different factors (\"%s\" and \"%s\") and cannot be compared."
                           % (ga.factor, gb.factor), "noncomparable")
        if gb.id in ga.overlaps or set(ga.sample_ids) & set(gb.sample_ids):
            raise ApiError(422, "These groups share samples, so they are left out of the comparison.", "overlapping_groups")

        rows = m.by_gene.get(gene.casefold(), [])
        if not rows:
            raise ApiError(404, "No probe in %s is labelled exactly \"%s\"." % (meta["accession"], gene), "gene_not_found")
        if probe is None:
            if len(rows) > 1:
                raise ApiError(400, "%d probes carry this gene label. Choose one probe." % len(rows), "probe_required")
            chosen = rows
        else:
            chosen = [i for i in rows if m.ids[i] == probe]
            if not chosen:
                if probe in m.by_id:
                    raise ApiError(422, "Probe %s does not belong to gene %s in this study." % (probe, gene), "probe_gene_mismatch")
                raise ApiError(404, "Probe %s was not found in this study." % probe, "probe_not_found")
        if len(chosen) != 1:
            raise ApiError(422, "Probe %s appears more than once in the table, so it is ambiguous." % m.ids[chosen[0]], "duplicate_probe")
        row = m.rows[chosen[0]]

        def side(g, only=None):
            used, missing = [], []
            for col, sid in zip(g.columns, g.sample_ids):
                if only is not None and sid not in only:
                    continue
                v = row[col]
                if math.isnan(v):
                    missing.append(sid)
                else:
                    used.append((sid, v))
            if not used:
                raise ApiError(422, "No numeric measurements for this probe in group \"%s\"." % g.label, "no_measurements")
            mean = math.fsum(v for _, v in used) / len(used)
            if not math.isfinite(mean):
                raise ApiError(422, "The mean could not be computed.", "non_finite_result")
            return {"id": g.id, "label": g.label, "factor": g.factor, "n": len(used),
                    "available": len(g.sample_ids) if only is None else len(only), "omitted": len(missing),
                    "omittedSampleIds": missing,
                    "mean": mean, "samples": [{"id": s, "value": v} for s, v in used]}

        paired = None
        if design == "paired":
            paired = self._pairs(m, ga, gb, row)
            sa, sb = side(ga, paired["aIds"]), side(gb, paired["bIds"])
            pair_diffs = paired.pop("diffs")
            diff = math.fsum(pair_diffs) / len(pair_diffs)
            for k in ("aIds", "bIds"):
                paired.pop(k)
            paired["meanOfPairedDifferences"] = diff
        else:
            sa, sb = side(ga), side(gb)
            diff = sa["mean"] - sb["mean"]
        if not math.isfinite(diff):
            raise ApiError(422, "The difference could not be computed.", "non_finite_result")
        others = []
        for g in m.groups:
            if g.factor != ga.factor and g.factor not in others:
                others.append(g.factor)
        out = self._common(meta, m)
        gene_label = m.identifiers[chosen[0]]
        word = "higher" if diff > 0 else "lower" if diff < 0 else "the same"
        if paired:
            how = "In the %d matched pairs, the average difference (%s minus %s) is %s." % (
                paired["nPairs"], sa["label"], sb["label"], "%.4g" % diff)
        elif diff == 0:
            how = "The average signal is the same in %s and %s." % (sa["label"], sb["label"])
        else:
            how = "The average signal for %s is %s in %s (%s) than in %s (%s)." % (
                gene_label, word, sa["label"], "%.4g" % sa["mean"], sb["label"], "%.4g" % sb["mean"])
        out.update({
            "gene": gene_label,
            "probe": m.ids[chosen[0]],
            "design": "paired" if paired else "unpaired",
            "statistic": ("paired comparison: mean of per-pair differences in deposited sample values (a minus b)" if paired
                          else "difference of observed group means of deposited sample values"),
            "a": sa, "b": sb,
            "difference": diff,
            "differenceMeaning": "mean of paired differences (a minus b)" if paired else "mean of a minus mean of b",
            "selectedFactor": ga.factor,
            "otherFactors": others,
            "factorNote": ("Groups are chosen by the factor \"%s\" only. %s" % (
                ga.factor, ("Other factors the deposit labels (%s) are not adjusted for and may differ between the groups."
                            % ", ".join(others)) if others else "The deposit labels no other factor.")),
            "nMeaning": "n counts deposited array measurements in a group. It is not a number of people and not independent replicates.",
            "interpretation": how + " This describes the deposited measurements only. It is not a test, not an adjusted "
                                   "effect, and says nothing about causes or patients.",
            "descriptive": True,
            "note": ("Descriptive only. These are deposited array signals for one probe in one study. "
                     "No significance, risk, count or clinical meaning is inferred, and samples are not assumed to be "
                     "independent biological replicates."),
        })
        if paired:
            out["paired"] = paired
        return out

    @staticmethod
    def _pairs(m, ga, gb, row):
        """Matched pairs for an explicit paired request: subsets of a person/donor factor that hold exactly
        one sample from each group. Without such subsets there is no paired analysis to offer.

        The person subsets must describe one consistent matching: a sample may not sit in two person
        subsets that group it with different samples. Such a deposit is rejected, never resolved by
        subset order. Identical assignments repeated under two person factors are one assignment."""
        sa_ids, sb_ids = set(ga.sample_ids), set(gb.sample_ids)
        both = sa_ids | sb_ids
        pairs, unusable = [], 0
        col = {n: k for k, n in enumerate(m.sample_names)}
        factors = set()
        assignments = {}      # restricted member set -> first subset that declares it
        owner = collections.defaultdict(set)
        for g in m.groups:
            if g.factor.strip().casefold() not in _PAIRING_FACTORS:
                continue
            members = frozenset(s for s in g.sample_ids if s in both)
            if not members:
                continue
            if members not in assignments:
                assignments[members] = g
            for s in members:
                owner[s].add(members)
        if any(len(v) > 1 for v in owner.values()):
            raise ApiError(422, "The deposit assigns at least one sample to different individuals or donors, so no single "
                                "matching exists. A paired comparison is not offered. The ordinary comparison of group "
                                "means is available instead.", "conflicting_pairing")
        for members, g in assignments.items():
            factors.add(g.factor)
            ina = [s for s in g.sample_ids if s in sa_ids]
            inb = [s for s in g.sample_ids if s in sb_ids]
            if len(ina) != 1 or len(inb) != 1:
                unusable += 1
                continue
            va, vb = row[col[ina[0]]], row[col[inb[0]]]
            if math.isnan(va) or math.isnan(vb):
                unusable += 1
                continue
            pairs.append({"individual": g.label, "subset": g.id, "a": {"id": ina[0], "value": va},
                          "b": {"id": inb[0], "value": vb}, "difference": va - vb})
        if not pairs:
            raise ApiError(422, "This deposit does not label matched individuals for these two groups, so a paired comparison "
                                "is not offered. The ordinary comparison of group means is available instead.", "not_paired")
        a_ids = {p["a"]["id"] for p in pairs}
        b_ids = {p["b"]["id"] for p in pairs}
        return {"factor": sorted(factors)[0] if len(factors) == 1 else ", ".join(sorted(factors)),
                "nPairs": len(pairs), "pairs": pairs, "diffs": [p["difference"] for p in pairs],
                "aIds": a_ids, "bIds": b_ids,
                "unpairedA": [s for s in ga.sample_ids if s not in a_ids],
                "unpairedB": [s for s in gb.sample_ids if s not in b_ids],
                "unusableIndividualSubsets": unusable,
                "note": "Only measurements that belong to a matched pair are used. Unmatched measurements are listed and left out."}


def _omit_text(omitted):
    names = {"noPaper": "no linked paper", "notCuratedDataset": "not a curated GDS entry", "unreadable": "unreadable record"}
    return ", ".join("%d %s" % (n, names[k]) for k, n in omitted.items() if n)
