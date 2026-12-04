"""Offline tests for the Workbench server and public-study backend.

Run from the repository root:
    python3 -m unittest discover -s workbench/tests -p "test_*.py" -v

ALL FIXTURES HERE ARE SYNTHETIC. Accessions (GDS9001, ...), PMIDs, sample IDs
and values were invented for these tests. They are not NCBI data, and no test
touches the network.
"""
import gzip
import hashlib
import http.client
import json
import math
import os
import sys
import threading
import unittest
import urllib.parse
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
WORKBENCH = os.path.dirname(HERE)
sys.path.insert(0, WORKBENCH)

import geo_backend as gb  # noqa: E402
import server as srv  # noqa: E402

SAMPLES = ["GSM9000001", "GSM9000002", "GSM9000003", "GSM9000004", "GSM9000005", "GSM9000006"]


def soft_text(dataset_type="Expression profiling by array", pmid="1000001", accession="GDS9001", extra_rows=(), table=True,
              individuals=False):
    L = []
    L.append("^DATABASE = SyntheticTestOnly")
    L.append("^DATASET = %s" % accession)
    L.append("!dataset_title = Synthetic test study")
    L.append("!dataset_type = %s" % dataset_type)
    for p in ([pmid] if isinstance(pmid, str) else list(pmid or [])):
        if p:
            L.append("!dataset_pubmed_id = %s" % p)
    L.append("!dataset_platform = GPL9999")
    L.append("!dataset_value_type = count")
    L.append("!dataset_update_date = Jan 01 2000")

    def subset(n, stype, desc, ids):
        L.extend(["^SUBSET = %s_%d" % (accession, n), "!subset_dataset_id = %s" % accession,
                  "!subset_description = %s" % desc, "!subset_sample_id = %s" % ",".join(ids),
                  "!subset_type = %s" % stype])
    subset(1, "disease state", "case", SAMPLES[0:3])
    subset(2, "disease state", "control", SAMPLES[3:6])
    subset(3, "disease state", "mixed", SAMPLES[2:4])          # overlaps 1 and 2
    subset(4, "agent", "drug", SAMPLES[0:2])
    subset(5, "agent", "vehicle", SAMPLES[2:4])
    if individuals:
        subset(6, "individual", "person 1", [SAMPLES[0], SAMPLES[3]])
        subset(7, "individual", "person 2", [SAMPLES[1], SAMPLES[4]])
        subset(8, "individual", "person 3", [SAMPLES[2]])          # no partner in the other group
    if table:
        L.append("^DATASET = %s" % accession)
        L.append("!dataset_table_begin")
        L.append("\t".join(["ID_REF", "IDENTIFIER"] + SAMPLES))
        rows = [
            ("P1", "GENEA", ["10", "12", "14", "4", "6", "8"]),
            ("P2", "GENEB", ["1", "2", "3", "4", "5", "6"]),
            ("P3", "GENEB", ["7", "8", "9", "10", "11", "12"]),
            ("P4", "GENEC", ["null", "NA", "nan", "1", "2", "3"]),
            ("P5", "GENED", ["1.5", "null", "2.5", "inf", "3", "abc"]),
            ("DUP", "GENEG", ["1", "1", "1", "1", "1", "1"]),
            ("DUP", "GENEG", ["2", "2", "2", "2", "2", "2"]),
            ("P8", "GeneH", ["0.1", "0.2", "0.30000000000000004", "1e-3", "2", "3"]),
        ]
        for rid, ident, vals in rows:
            L.append("\t".join([rid, ident] + vals))
        for r in extra_rows:
            L.append(r)
        L.append("!dataset_table_end")
    return "\n".join(L) + "\n"


def gz(text):
    return gzip.compress(text.encode("utf-8"), mtime=0)


def doc(uid, acc, entrytype="GDS", pmids=("1000001",), n="6", taxon="Synthetic organism", title=None, gdstype="Expression profiling by array"):
    return {"uid": uid, "accession": acc, "entrytype": entrytype, "title": title or "Synthetic study %s" % acc,
            "summary": "synthetic", "n_samples": n, "taxon": taxon, "pubmedids": list(pmids), "gse": "9001", "gpl": "9999",
            "gdstype": gdstype}


def pubmed_xml(pmid, title="Synthetic paper title", year="2001", sections=(("OBJECTIVE", "We studied synthetic things. We did not study anything else."),
                                                                     ("RESULTS", "Nothing was real.")), journal="Syn J"):
    abstract = ""
    if sections:
        abstract = "<Abstract>%s</Abstract>" % "".join(
            '<AbstractText Label="%s">%s</AbstractText>' % (l, t) if l else "<AbstractText>%s</AbstractText>" % t
            for l, t in sections)
    return ('<?xml version="1.0"?><PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">%s</PMID>'
            "<Article><Journal><JournalIssue><PubDate><Year>%s</Year></PubDate></JournalIssue><Title>%s full</Title>"
            "<ISOAbbreviation>%s</ISOAbbreviation></Journal><ArticleTitle>%s</ArticleTitle>%s</Article></MedlineCitation>"
            "</PubmedArticle></PubmedArticleSet>" % (pmid, year, journal, journal, title, abstract)).encode()


class FakeTransport:
    """Routes the fixed NCBI URLs to synthetic answers. Records every call."""

    def __init__(self):
        self.calls = []
        self.soft = {"GDS9001": gz(soft_text())}
        self.docs = {
            "209001": doc("209001", "GDS9001"),
            "209002": doc("209002", "GDS9002", pmids=()),
            "209003": doc("209003", "GSE9003", entrytype="GSE"),
            "209004": doc("209004", "GDS9004", gdstype="Methylation profiling by array"),
            "209005": doc("209005", "GDS9005"),            # catalogue entry, but no data file
            "209006": doc("209006", "GDS9006"),            # data file with unsupported assay
            "209007": doc("209007", "GDS9007"),            # data file naming a different paper
            "209008": doc("209008", "GDS9008"),            # data file without a table
            "209010": doc("209010", "GDS9010", pmids=("1000001", "1000002")),   # two linked papers
            "209011": doc("209011", "GDS9011"),            # matched individuals
            "209012": doc("209012", "GDS9012", pmids=("1000001", "1000003")),   # catalogue and file disagree in part
            "209013": doc("209013", "GDS9013", pmids=("1000004",)),             # PubMed has no such record
        }
        self.soft["GDS9006"] = gz(soft_text(dataset_type="SNP genotyping by array", accession="GDS9006"))
        self.soft["GDS9007"] = gz(soft_text(pmid="42", accession="GDS9007"))
        self.soft["GDS9008"] = gz(soft_text(accession="GDS9008", table=False))
        self.soft["GDS9010"] = gz(soft_text(pmid=["1000001", "1000002"], accession="GDS9010"))
        self.soft["GDS9011"] = gz(soft_text(accession="GDS9011", individuals=True))
        self.soft["GDS9012"] = gz(soft_text(pmid=["1000001", "1000004"], accession="GDS9012"))
        self.soft["GDS9013"] = gz(soft_text(pmid="1000004", accession="GDS9013"))
        self.pubmed = {
            "1000001": pubmed_xml("1000001"),
            "1000002": pubmed_xml("1000002", title="Second synthetic paper", sections=()),
            "1000003": pubmed_xml("1000003", title="Third"),
            "1000004": pubmed_xml("555", title="Wrong record"),     # answers with a different PMID
        }
        self.fail = None   # exception to raise for the next eutils call

    def count(self, kind):
        return sum(1 for u in self.calls if kind in u)

    def __call__(self, url, max_bytes, timeout):
        gb.check_url(url)
        self.calls.append(url)
        p = urllib.parse.urlsplit(url)
        q = urllib.parse.parse_qs(p.query)
        if p.hostname == gb.FTP_HOST:
            acc = p.path.rsplit("/", 1)[1].split(".")[0]
            if acc not in self.soft:
                raise gb.UpstreamHTTPError(404)
            data = self.soft[acc]
            if len(data) > max_bytes:
                raise gb.UpstreamTooLarge("big")
            return data
        if p.path == gb.EFETCH_PATH:
            assert q["db"] == ["pubmed"] and q["retmode"] == ["xml"]
            v = self.pubmed.get(q["id"][0])
            if isinstance(v, Exception):
                raise v
            if v is None:
                raise gb.UpstreamHTTPError(404)
            return v
        if self.fail is not None:
            exc, self.fail = self.fail, None
            raise exc
        if p.path == gb.ESEARCH_PATH:
            assert q["db"] == ["gds"] and q["retmode"] == ["json"]
            term = q["term"][0]
            assert term.endswith(" AND gds[Entry Type]") and term.startswith("(")
            if "GDS9001" in term:
                ids, count = ["209001"], 1
            elif "GDS9002" in term:
                ids, count = ["209002"], 1
            elif "GSE9003" in term:
                ids, count = ["209003"], 1
            elif "GDS9999" in term:
                ids, count = [], 0
            elif "GDS" in term:
                acc = term[1:term.index(")")]
                uid = "209" + acc[-3:]
                ids, count = [uid], 1
            elif "cancer" in term:
                ids, count = ["209001", "209002", "209003", "209004"], 45
            elif "bad" in term:
                return b"not json"
            elif "errjson" in term:
                return json.dumps({"ERROR": "nope"}).encode()
            else:
                ids, count = [], 0
            return json.dumps({"esearchresult": {"count": str(count), "retmax": str(len(ids)), "idlist": ids}}).encode()
        if p.path == gb.ESUMMARY_PATH:
            assert q["db"] == ["gds"]
            ids = q["id"][0].split(",")
            result = {"uids": ids}
            for i in ids:
                if i in self.docs:
                    result[i] = self.docs[i]
            return json.dumps({"header": {}, "result": result}).encode()
        raise AssertionError(url)


def make_backend(**limit_overrides):
    t = FakeTransport()
    limits = gb.Limits(**limit_overrides) if limit_overrides else gb.Limits()
    return gb.Backend(transport=t, limits=limits, clock=lambda: 1_000_000.0), t


def err(testcase, fn, *a, status=None, code=None):
    with testcase.assertRaises(gb.ApiError) as cm:
        fn(*a)
    if status is not None:
        testcase.assertEqual(cm.exception.status, status, cm.exception.message)
    if code is not None:
        testcase.assertEqual(cm.exception.code, code, cm.exception.message)
    return cm.exception


class UrlTests(unittest.TestCase):
    def test_data_url_forms(self):
        self.assertEqual(gb.data_url("GDS507"), "https://ftp.ncbi.nlm.nih.gov/geo/datasets/GDSnnn/GDS507/soft/GDS507.soft.gz")
        self.assertEqual(gb.data_url("GDS1234"), "https://ftp.ncbi.nlm.nih.gov/geo/datasets/GDS1nnn/GDS1234/soft/GDS1234.soft.gz")
        self.assertEqual(gb.data_url("GDS12345"), "https://ftp.ncbi.nlm.nih.gov/geo/datasets/GDS12nnn/GDS12345/soft/GDS12345.soft.gz")
        self.assertEqual(gb.data_url("GDS999"), "https://ftp.ncbi.nlm.nih.gov/geo/datasets/GDSnnn/GDS999/soft/GDS999.soft.gz")
        for bad in ("gds507", "GDS", "GDS0", "../x", "GDS5/../x"):
            with self.assertRaises(ValueError):
                gb.data_url(bad)

    def test_only_fixed_endpoints(self):
        ok = gb.data_url("GDS507")
        self.assertEqual(gb.check_url(ok), ok)
        for bad in ("http://ftp.ncbi.nlm.nih.gov/geo/datasets/GDSnnn/GDS507/soft/GDS507.soft.gz",
                    "https://evil.example/geo/datasets/GDSnnn/GDS507/soft/GDS507.soft.gz",
                    "https://ftp.ncbi.nlm.nih.gov.evil.example/x",
                    "https://ftp.ncbi.nlm.nih.gov/geo/datasets/GDSnnn/GDS507/soft/GDS507.soft.gz?x=1",
                    "https://ftp.ncbi.nlm.nih.gov/geo/series/GSE1/soft/x.gz",
                    "https://user@eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi",
                    "https://eutils.ncbi.nlm.nih.gov:8443/entrez/eutils/esearch.fcgi",
                    "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/elink.fcgi",
                    "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi/../x",
                    "https://evil.example/entrez/eutils/efetch.fcgi?db=pubmed&id=1",
                    "http://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=1",
                    "file:///etc/passwd"):
            with self.assertRaises(ValueError, msg=bad):
                gb.check_url(bad)
        ok = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=1"
        self.assertEqual(gb.check_url(ok), ok)


class ParserTests(unittest.TestCase):
    def test_values(self):
        import math
        for t in ("", " ", "null", "NULL", "NA", "n/a", "nan", "inf", "-inf", "Infinity", "abc", "1_0", "0x10", "--1", "1e999"):
            self.assertTrue(math.isnan(gb.parse_value(t)), t)
        self.assertEqual(gb.parse_value("0"), 0.0)
        self.assertEqual(gb.parse_value(" -1.5e2 "), -150.0)
        self.assertEqual(gb.parse_value(".5"), 0.5)

    def test_assay_support(self):
        self.assertTrue(gb.assay_supported("Expression profiling by array"))
        self.assertTrue(gb.assay_supported("gene expression array-based profiling"))
        for t in ("", None, "Expression profiling by high throughput sequencing", "SNP genotyping by array",
                  "Methylation profiling by array", "Non-coding RNA profiling by array"):
            self.assertFalse(gb.assay_supported(t), t)

    def test_parse_groups_and_table(self):
        p = gb.parse_soft_gz(gz(soft_text()), "GDS9001", gb.Limits())
        self.assertEqual(p.sample_names, SAMPLES)
        self.assertEqual(len(p.ids), 8)
        ids = [g.id for g in p.groups]
        self.assertEqual(ids, ["GDS9001_1", "GDS9001_2", "GDS9001_3", "GDS9001_4", "GDS9001_5"])
        g = p.groups_by_id
        self.assertEqual(g["GDS9001_1"].sample_ids, SAMPLES[0:3])
        self.assertEqual(g["GDS9001_1"].overlaps, ["GDS9001_3"])
        self.assertEqual(sorted(g["GDS9001_3"].overlaps), ["GDS9001_1", "GDS9001_2"])
        self.assertEqual(g["GDS9001_4"].overlaps, [])      # agent subsets 4 and 5 are disjoint
        self.assertEqual(p.by_gene["geneb"], [1, 2])
        self.assertEqual(list(p.rows[0]), [10, 12, 14, 4, 6, 8])

    def test_titles_are_never_used_for_groups(self):
        text = soft_text().replace("!dataset_title = Synthetic test study", "!dataset_title = tumour vs normal")
        p = gb.parse_soft_gz(gz(text), "GDS9001", gb.Limits())
        self.assertEqual([x.label for x in p.groups], ["case", "control", "mixed", "drug", "vehicle"])

    def test_malformed_rows_are_counted_not_zero_filled(self):
        text = soft_text(extra_rows=("SHORT\tGENEZ\t1\t2",))
        p = gb.parse_soft_gz(gz(text), "GDS9001", gb.Limits())
        self.assertEqual(p.malformed_rows, 1)
        self.assertNotIn("SHORT", p.ids)

    def test_bad_inputs(self):
        lim = gb.Limits()
        err(self, gb.parse_soft_gz, b"not gzip", "GDS9001", lim, code="unsupported_data")
        err(self, gb.parse_soft_gz, gz(soft_text())[:40], "GDS9001", lim, code="unsupported_data")
        err(self, gb.parse_soft_gz, gz(soft_text(table=False)), "GDS9001", lim, status=404, code="matrix_missing")
        err(self, gb.parse_soft_gz, gz(soft_text(accession="GDS1")), "GDS9001", lim, code="unsupported_data")
        err(self, gb.parse_soft_gz, gz(soft_text().replace("ID_REF", "PROBE")), "GDS9001", lim, code="unsupported_data")

    def test_expanded_size_bound(self):
        bomb = gzip.compress(b"!x = " + b"0" * 5_000_000 + b"\n", mtime=0)
        self.assertLess(len(bomb), 100_000)
        err(self, gb.parse_soft_gz, bomb, "GDS9001", gb.Limits(max_expanded=1_000_000), status=422, code="file_too_large")

    def test_long_line_bound(self):
        data = gzip.compress(b"!x = " + b"0" * 5000 + b"\n", mtime=0)
        err(self, gb.parse_soft_gz, data, "GDS9001", gb.Limits(max_line=1000), code="unsupported_data")

    def test_long_line_bound_terminated_and_unterminated(self):
        lim = gb.Limits(max_line=1000)
        for tail in (b"\n", b""):
            err(self, gb.parse_soft_gz, gzip.compress(b"!x = " + b"0" * 5000 + tail, mtime=0), "GDS9001", lim,
                code="unsupported_data")
            # an over-long completed line followed by normal lines is still caught
            err(self, gb.parse_soft_gz, gzip.compress(b"!x = " + b"0" * 5000 + b"\n!y = 1" + tail, mtime=0), "GDS9001", lim,
                code="unsupported_data")
        ok = gzip.compress(("!x = " + "0" * 900 + "\n").encode(), mtime=0)
        err(self, gb.parse_soft_gz, ok, "GDS9001", lim, status=404, code="matrix_missing")   # within bound: fails later, for no table

    def test_row_and_cell_bounds(self):
        err(self, gb.parse_soft_gz, gz(soft_text()), "GDS9001", gb.Limits(max_rows=3), code="file_too_large")
        err(self, gb.parse_soft_gz, gz(soft_text()), "GDS9001", gb.Limits(max_cells=20), code="file_too_large")

    def test_streaming_roundtrip_over_chunk_boundaries(self):
        big = soft_text(extra_rows=["R%d\tG%d\t%s" % (i, i, "\t".join(["1.5"] * 6)) for i in range(20000)])
        p = gb.parse_soft_gz(gz(big), "GDS9001", gb.Limits())
        self.assertEqual(len(p.ids), 8 + 20000)
        self.assertEqual(p.ids[-1], "R19999")
        # also with a raw zlib stream split across member-sized chunks
        co = zlib.compressobj(wbits=31)
        z = co.compress(big.encode()) + co.flush()
        self.assertEqual(len(gb.parse_soft_gz(z, "GDS9001", gb.Limits()).ids), 20008)


class SearchTests(unittest.TestCase):
    def test_topic_search_filters_and_reports_omissions(self):
        b, t = make_backend()
        r = b.search("  cancer  ")
        self.assertEqual([s["accession"] for s in r["studies"]], ["GDS9001", "GDS9004"])
        self.assertEqual(r["omitted"], {"noPaper": 1, "notCuratedDataset": 1, "unreadable": 0})
        self.assertEqual(r["total"], 45)
        self.assertTrue(r["refine"])
        self.assertIn("refine", r["message"])
        s = r["studies"][0]
        self.assertEqual(s["paperUrl"], "https://pubmed.ncbi.nlm.nih.gov/1000001/")
        self.assertEqual(s["studyUrl"], "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GDS9001")
        self.assertEqual((s["organism"], s["sampleCount"], s["title"]), ("Synthetic organism", 6, "Synthetic study GDS9001"))
        self.assertTrue(s["analysisSupported"])
        self.assertFalse(r["studies"][1]["analysisSupported"])
        self.assertIn("unsupportedReason", r["studies"][1])
        self.assertEqual(t.count("ftp.ncbi"), 0)   # search never downloads data

    def test_query_is_parenthesised_and_sanitised(self):
        b, t = make_backend()
        b.search('cancer) OR (x [Title] "y"')
        term = urllib.parse.parse_qs(urllib.parse.urlsplit(t.calls[0]).query)["term"][0]
        self.assertEqual(term, "(cancer OR x Title y) AND gds[Entry Type]")

    def test_exact_accession(self):
        b, _ = make_backend()
        r = b.search("gds9001")
        self.assertEqual([s["accession"] for s in r["studies"]], ["GDS9001"])
        r = b.search("GDS9002")                   # exists but has no paper
        self.assertEqual(r["studies"], [])
        self.assertEqual(r["status"], "empty")
        self.assertEqual(r["omitted"]["noPaper"], 1)
        self.assertIn("left out", r["message"])

    def test_empty_is_success(self):
        b, _ = make_backend()
        r = b.search("zzzz nothing")
        self.assertEqual(r["studies"], [])
        self.assertEqual(r["status"], "empty")
        self.assertTrue(r["message"])

    def test_bad_queries(self):
        b, _ = make_backend()
        err(self, b.search, None, status=400, code="empty_query")
        err(self, b.search, " ( ) ", status=400, code="empty_query")
        err(self, b.search, "a", status=400, code="query_too_short")
        err(self, b.search, "x" * 201, status=400, code="query_too_long")

    def test_provider_failures(self):
        b, t = make_backend()
        t.fail = gb.UpstreamHTTPError(503)
        err(self, b.search, "kidney", status=502, code="upstream_error")
        t.fail = gb.UpstreamTimeout("t")
        err(self, b.search, "liver", status=504, code="upstream_timeout")
        t.fail = gb.UpstreamError("down")
        err(self, b.search, "lung", status=502, code="upstream_error")
        err(self, b.search, "bad query", status=502, code="upstream_error")
        err(self, b.search, "errjson", status=502, code="upstream_error")

    def test_search_cache(self):
        b, t = make_backend()
        b.search("cancer")
        n = len(t.calls)
        b.search("cancer")
        self.assertEqual(len(t.calls), n)


class StudyTests(unittest.TestCase):
    def test_study_payload(self):
        b, t = make_backend()
        s = b.study("gds9001")
        raw = t.soft["GDS9001"]
        self.assertEqual(s["sha256"], hashlib.sha256(raw).hexdigest())
        self.assertEqual(s["hashed"]["bytes"], len(raw))
        self.assertIn("compressed", s["hashed"]["what"])
        self.assertEqual(s["dataUrl"], gb.data_url("GDS9001"))
        self.assertEqual(s["paperUrl"], "https://pubmed.ncbi.nlm.nih.gov/1000001/")
        self.assertEqual(s["valueType"], "count")        # GEO's own wording, kept literally
        self.assertNotEqual(s["units"], "count")
        self.assertIn("array signal", s["units"])
        self.assertEqual(s["dataVersion"]["updateDate"], "Jan 01 2000")
        self.assertEqual([(g["id"], g["factor"], g["label"], g["n"]) for g in s["groups"]][:2],
                         [("GDS9001_1", "disease state", "case", 3), ("GDS9001_2", "disease state", "control", 3)])
        self.assertEqual(s["groups"][0]["overlaps"], ["GDS9001_3"])
        self.assertEqual(s["tableSampleCount"], 6)
        json.dumps(s, allow_nan=False)

    def test_one_download_serves_all_calls(self):
        b, t = make_backend()
        b.study("GDS9001")
        b.probes("GDS9001", "GENEA")
        b.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
        self.assertEqual(t.count("ftp.ncbi"), 1)

    def test_matrix_cache_is_bounded(self):
        b, t = make_backend()
        t.soft["GDS9002"] = gz(soft_text(accession="GDS9002"))
        t.docs["209002"] = doc("209002", "GDS9002")
        t.soft["GDS9005"] = gz(soft_text(accession="GDS9005"))
        for a in ("GDS9001", "GDS9002", "GDS9005"):
            b.study(a)
        b.study("GDS9001")          # evicted (cache keeps 2), so downloaded again
        self.assertEqual(t.count("ftp.ncbi"), 4)

    def test_rejections(self):
        b, t = make_backend()
        err(self, b.study, "GDS9999", status=404, code="study_not_found")
        err(self, b.study, "GSE9003", status=400, code="bad_accession")
        err(self, b.study, "GDS9002", status=422, code="no_paper")
        err(self, b.study, "../etc/passwd", status=400, code="bad_accession")
        err(self, b.study, None, status=400, code="missing_parameter")
        err(self, b.study, "GDS9005", status=404, code="matrix_missing")
        err(self, b.study, "GDS9006", status=422, code="unsupported_data")
        err(self, b.study, "GDS9007", status=422, code="paper_mismatch")
        err(self, b.study, "GDS9008", status=404, code="matrix_missing")

    def test_catalogue_entry_must_be_exact_curated_gds(self):
        b, t = make_backend()
        t.docs["209001"]["entrytype"] = "GSE"
        err(self, b.study, "GDS9001", status=404, code="study_not_found")

    def test_download_limits_and_errors(self):
        b, t = make_backend(max_compressed=100)
        err(self, b.study, "GDS9001", status=422, code="file_too_large")
        b, t = make_backend(max_expanded=500)
        err(self, b.study, "GDS9001", status=422, code="file_too_large")
        b, t = make_backend()

        def flaky(exc):
            def tr(url, m, to):
                if "ftp." in url:
                    raise exc
                return t(url, m, to)
            return tr
        b._transport = flaky(gb.UpstreamTimeout("x"))
        err(self, b.study, "GDS9001", status=504, code="upstream_timeout")
        b._transport = flaky(gb.UpstreamHTTPError(500))
        err(self, b.study, "GDS9001", status=502, code="upstream_error")
        b._transport = flaky(gb.UpstreamError("down"))
        err(self, b.study, "GDS9001", status=502, code="upstream_error")

    def test_transport_that_ignores_the_byte_limit_is_still_bounded(self):
        b, t = make_backend()
        raw = t.soft["GDS9001"]
        b._transport = lambda url, m, to: raw if "ftp." in url else t(url, m, to)
        b.limits = gb.Limits(max_compressed=10)
        err(self, b.study, "GDS9001", status=422, code="file_too_large")


class ProbeTests(unittest.TestCase):
    def setUp(self):
        self.b, self.t = make_backend()

    def test_single_and_case_insensitive(self):
        r = self.b.probes("GDS9001", "genea")
        self.assertEqual(r["probes"], [{"id": "P1", "gene": "GENEA"}])
        self.assertFalse(r["selectionRequired"])
        r = self.b.probes("GDS9001", "GENEH")
        self.assertEqual(r["probes"], [{"id": "P8", "gene": "GeneH"}])

    def test_multiple_require_selection(self):
        r = self.b.probes("GDS9001", "GeneB")
        self.assertEqual([p["id"] for p in r["probes"]], ["P2", "P3"])
        self.assertTrue(r["selectionRequired"])

    def test_exact_label_only(self):
        r = self.b.probes("GDS9001", "GENE")
        self.assertEqual(r["probes"], [])
        self.assertEqual(r["status"], "empty")
        self.assertEqual(self.b.probes("GDS9001", "GENEAA")["probes"], [])

    def test_missing_gene(self):
        err(self, self.b.probes, "GDS9001", "  ", status=400, code="missing_parameter")


class CompareTests(unittest.TestCase):
    def setUp(self):
        self.b, self.t = make_backend()

    def cmp(self, gene, probe, a="GDS9001_1", b="GDS9001_2"):
        return self.b.compare("GDS9001", gene, probe, a, b)

    def test_arithmetic(self):
        r = self.cmp("GENEA", "P1")
        self.assertEqual(r["a"]["mean"], 12.0)
        self.assertEqual(r["b"]["mean"], 6.0)
        self.assertEqual(r["difference"], 6.0)
        self.assertEqual((r["a"]["n"], r["b"]["n"]), (3, 3))
        self.assertEqual(r["a"]["samples"], [{"id": SAMPLES[0], "value": 10.0}, {"id": SAMPLES[1], "value": 12.0}, {"id": SAMPLES[2], "value": 14.0}])
        self.assertEqual(r["gene"], "GENEA")
        self.assertEqual(r["probe"], "P1")
        self.assertEqual(r["sha256"], hashlib.sha256(self.t.soft["GDS9001"]).hexdigest())
        self.assertEqual(r["paperUrl"], "https://pubmed.ncbi.nlm.nih.gov/1000001/")
        self.assertTrue(r["descriptive"])
        self.assertEqual(r["valueType"], "count")
        self.assertIn("array signal", r["units"])
        self.assertEqual(r["differenceMeaning"], "mean of a minus mean of b")

    def test_direction_is_a_minus_b(self):
        r = self.cmp("GENEA", "P1", "GDS9001_2", "GDS9001_1")
        self.assertEqual(r["difference"], -6.0)

    def test_probe_optional_when_unique(self):
        self.assertEqual(self.cmp("GeneA", None)["probe"], "P1")

    def test_precision_is_preserved(self):
        r = self.cmp("GENEH", "P8")
        self.assertEqual(r["a"]["samples"][2]["value"], 0.30000000000000004)
        self.assertEqual(r["a"]["mean"], math.fsum([0.1, 0.2, 0.30000000000000004]) / 3)
        self.assertEqual(r["b"]["samples"][0]["value"], 0.001)

    def test_missing_values_are_omitted_never_zero_filled(self):
        r = self.cmp("GENED", "P5")
        self.assertEqual((r["a"]["n"], r["a"]["available"], r["a"]["omitted"]), (2, 3, 1))
        self.assertEqual(r["a"]["omittedSampleIds"], [SAMPLES[1]])
        self.assertEqual(r["a"]["mean"], 2.0)           # not (1.5+0+2.5)/3
        self.assertEqual((r["b"]["n"], r["b"]["omitted"]), (1, 2))   # inf and text are missing
        self.assertEqual(r["b"]["mean"], 3.0)
        self.assertEqual(r["difference"], -1.0)
        json.dumps(r, allow_nan=False)

    def test_no_measurements_fails(self):
        err(self, self.cmp, "GENEC", "P4", status=422, code="no_measurements")

    def test_multiple_probes_require_selection(self):
        err(self, self.cmp, "GENEB", None, status=400, code="probe_required")
        self.assertEqual(self.cmp("GENEB", "P3")["a"]["mean"], 8.0)

    def test_probe_must_belong_to_gene(self):
        err(self, self.cmp, "GENEB", "P1", status=422, code="probe_gene_mismatch")
        err(self, self.cmp, "GENEB", "NOPE", status=404, code="probe_not_found")
        err(self, self.cmp, "GENEB", "p2", status=404, code="probe_not_found")   # probe ids are exact
        err(self, self.cmp, "NOSUCH", "P1", status=404, code="gene_not_found")

    def test_duplicate_probe_id_is_ambiguous(self):
        err(self, self.cmp, "GENEG", "DUP", status=422, code="duplicate_probe")
        err(self, self.cmp, "GENEG", None, status=400, code="probe_required")

    def test_overlapping_groups_are_excluded(self):
        err(self, self.cmp, "GENEA", "P1", "GDS9001_1", "GDS9001_3", status=422, code="overlapping_groups")
        err(self, self.cmp, "GENEA", "P1", "GDS9001_3", "GDS9001_2", status=422, code="overlapping_groups")

    def test_different_factors_are_not_comparable(self):
        err(self, self.cmp, "GENEA", "P1", "GDS9001_1", "GDS9001_5", status=422, code="noncomparable")

    def test_same_factor_distinct_groups_work(self):
        r = self.cmp("GENEA", "P1", "GDS9001_4", "GDS9001_5")
        self.assertEqual((r["a"]["n"], r["b"]["n"]), (2, 2))
        self.assertEqual(r["difference"], 11.0 - 9.0)

    def test_group_errors(self):
        err(self, self.cmp, "GENEA", "P1", "GDS9001_1", "GDS9001_1", status=400, code="same_group")
        err(self, self.cmp, "GENEA", "P1", "GDS9001_1", "nope", status=404, code="group_not_found")
        err(self, self.cmp, "GENEA", "P1", "", "GDS9001_2", status=400, code="missing_parameter")
        err(self, self.b.compare, "GDS9001", None, "P1", "GDS9001_1", "GDS9001_2", status=400, code="missing_parameter")

    def test_no_sample_title_grouping(self):
        # Group ids must come from the study's subsets; a made-up label is not a group.
        err(self, self.cmp, "GENEA", "P1", "case", "control", status=404, code="group_not_found")


class PaperTests(unittest.TestCase):
    KEYS = {"title", "year", "pmid", "url", "excerpt", "status"}

    def test_citation_on_study_and_compare_is_identical(self):
        b, t = make_backend()
        s = b.study("GDS9001")
        c = b.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
        self.assertEqual(s["citation"], c["citation"])
        cit = s["citation"]
        self.assertTrue(self.KEYS <= set(cit))
        self.assertEqual((cit["pmid"], cit["year"], cit["status"], cit["title"], cit["source"]),
                         ("1000001", 2001, "available", "Synthetic paper title", "Syn J"))
        self.assertEqual(cit["url"], "https://pubmed.ncbi.nlm.nih.gov/1000001/")
        self.assertEqual(cit["excerpt"], "We studied synthetic things. We did not study anything else.")
        self.assertEqual(cit["excerptSection"], "OBJECTIVE")
        self.assertIn("computed by this app from the deposited GEO data file", cit["note"])
        self.assertNotIn("independent", cit["note"])
        self.assertIn("computed by this app", cit["note"])
        self.assertIn("quoted from the authors", cit["note"])
        self.assertNotIn("did not report", cit["note"])
        for k in ("pubmedIds", "papers", "paperUrl"):
            self.assertEqual(s[k], c[k])
        self.assertEqual(s["pubmedIds"], ["1000001"])
        self.assertEqual(s["papers"], [{"pmid": "1000001", "url": "https://pubmed.ncbi.nlm.nih.gov/1000001/", "primary": True}])
        json.dumps(c, allow_nan=False)

    def test_one_pubmed_fetch_serves_study_and_every_compare(self):
        b, t = make_backend()
        b.study("GDS9001")
        b.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
        b.compare("GDS9001", "GENEA", "P1", "GDS9001_2", "GDS9001_1")
        self.assertEqual(t.count("efetch"), 1)
        self.assertEqual(t.count("ftp.ncbi"), 1)
        self.assertIn("id=1000001", [u for u in t.calls if "efetch" in u][0])

    def test_search_never_fetches_citations(self):
        b, t = make_backend()
        b.search("cancer")
        b.search("GDS9001")
        self.assertEqual(t.count("efetch"), 0)

    def test_no_abstract_keeps_title_and_link(self):
        b, t = make_backend()
        t.docs["209001"]["pubmedids"] = ["1000002"]
        t.soft["GDS9001"] = gz(soft_text(pmid="1000002"))
        cit = b.study("GDS9001")["citation"]
        self.assertEqual((cit["status"], cit["title"], cit["excerpt"], cit["pmid"]), ("no_abstract", "Second synthetic paper", None, "1000002"))
        self.assertEqual(cit["url"], "https://pubmed.ncbi.nlm.nih.gov/1000002/")

    def test_transient_pubmed_failure_keeps_arithmetic(self):
        for exc in (gb.UpstreamTimeout("x"), gb.UpstreamHTTPError(503), gb.UpstreamError("down")):
            b, t = make_backend()
            t.pubmed["1000001"] = exc
            r = b.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
            self.assertEqual(r["difference"], 6.0)
            cit = r["citation"]
            self.assertTrue(self.KEYS <= set(cit))
            self.assertEqual((cit["status"], cit["title"], cit["year"], cit["excerpt"]), ("unavailable", None, None, None))
            self.assertEqual(cit["url"], "https://pubmed.ncbi.nlm.nih.gov/1000001/")
            self.assertIn("missing", cit["message"])
            self.assertEqual(r["paperUrl"], cit["url"])

    def test_malformed_unsafe_or_wrong_record_is_unavailable(self):
        bad = {"junk": b"not xml", "entity": b'<!DOCTYPE x [<!ENTITY a "b">]><PubmedArticleSet/>',
               "empty": b"<PubmedArticleSet></PubmedArticleSet>", "wrongpmid": pubmed_xml("555"),
               "notitle": pubmed_xml("1000001", title="")}
        for name, raw in bad.items():
            b, t = make_backend()
            t.pubmed["1000001"] = raw
            cit = b.study("GDS9001")["citation"]
            self.assertEqual(cit["status"], "unavailable", name)
            self.assertIsNone(cit["title"], name)
            self.assertEqual(cit["pmid"], "1000001")

    def test_only_the_requested_pmid_is_used_from_a_multi_article_reply(self):
        b, t = make_backend()

        def inner(raw):
            s = raw.decode()
            return s[s.index("<PubmedArticle>"):s.index("</PubmedArticleSet>")]
        t.pubmed["1000001"] = ("<PubmedArticleSet>" + inner(pubmed_xml("777", title="Other paper"))
                               + inner(pubmed_xml("1000001")) + "</PubmedArticleSet>").encode()
        self.assertEqual(b.study("GDS9001")["citation"]["title"], "Synthetic paper title")
        b, t2 = make_backend()
        t2.docs["209001"]["pubmedids"] = ["1000001"]
        t2.pubmed["1000001"] = ("<PubmedArticleSet>" + inner(pubmed_xml("777", title="Other paper")) + "</PubmedArticleSet>").encode()
        self.assertEqual(b.study("GDS9001")["citation"]["status"], "unavailable")

    def test_excerpt_is_whole_sentences_within_the_word_limit(self):
        words25 = " ".join("W%d" % i for i in range(25))
        self.assertEqual(gb.short_excerpt(words25), words25)
        self.assertEqual(gb.short_excerpt("A b. " + words25), "A b.")
        long_one = " ".join("W%d" % i for i in range(40))
        self.assertIsNone(gb.short_excerpt(long_one))          # never a cut-off fragment
        s = ("Cells did not respond to treatment. Expression was unchanged in all of the groups that were studied here, "
             "as the authors went on to say at considerable length in the text.")
        e = gb.short_excerpt(s)
        self.assertEqual(e, "Cells did not respond to treatment.")
        self.assertIn("not", e)
        # A long first sentence is not replaced by a shorter later one that leaves out its negation.
        self.assertIsNone(gb.short_excerpt(long_one + ". It was not so."))
        # Abbreviations do not end a sentence.
        self.assertEqual(gb.short_excerpt("Rates differed, e.g. Group A was higher. Next."), "Rates differed, e.g. Group A was higher. Next.")
        self.assertIsNone(gb.short_excerpt("   "))

    def test_abstract_with_only_long_sentences_is_not_called_missing(self):
        long_one = " ".join("W%d" % i for i in range(40)) + "."
        b, t = make_backend()
        t.pubmed["1000001"] = pubmed_xml("1000001", sections=(("RESULTS", long_one),))
        cit = b.study("GDS9001")["citation"]
        self.assertEqual((cit["status"], cit["excerpt"], cit["title"]), ("no_short_excerpt", None, "Synthetic paper title"))
        self.assertEqual(cit["url"], "https://pubmed.ncbi.nlm.nih.gov/1000001/")
        self.assertNotEqual(cit["status"], "no_abstract")
        b, t = make_backend()
        t.pubmed["1000001"] = pubmed_xml("1000001", sections=(("BACKGROUND", long_one), ("RESULTS", "No effect was seen.")))
        cit = b.study("GDS9001")["citation"]
        self.assertEqual((cit["status"], cit["excerpt"], cit["excerptSection"]), ("available", "No effect was seen.", "RESULTS"))

    def test_background_is_not_quoted_when_methods_or_results_are_available(self):
        def cit_for(sections, replace=()):
            b, t = make_backend()
            raw = pubmed_xml("1000001", sections=sections)
            for a, c in replace:
                raw = raw.replace(a, c)
            t.pubmed["1000001"] = raw
            return b.study("GDS9001")["citation"]
        bg = "There is no effective treatment."
        cit = cit_for((("BACKGROUND", bg), ("METHODS", "We compared two groups of cells.")))
        self.assertEqual((cit["status"], cit["excerpt"], cit["excerptSection"]), ("available", "We compared two groups of cells.", "METHODS"))
        self.assertEqual((cit["year"], cit["pmid"]), (2001, "1000001"))
        # Objective, then methods, then results, whatever the order in the abstract.
        cit = cit_for((("BACKGROUND", bg), ("RESULTS", "No effect was seen."), ("METHODS", "We compared cells."),
                       ("AIM", "We asked about cells.")))
        self.assertEqual((cit["excerpt"], cit["excerptSection"]), ("We asked about cells.", "AIM"))
        # PubMed's NlmCategory is recognised when the author's label is unusual.
        cit = cit_for((("Why", bg), ("What we did", "We compared cells.")),
                      replace=((b'Label="Why"', b'Label="Why" NlmCategory="BACKGROUND"'),
                               (b'Label="What we did"', b'Label="What we did" NlmCategory="METHODS"')))
        self.assertEqual((cit["excerpt"], cit["excerptSection"]), ("We compared cells.", "What we did"))
        # Only background: title and link alone, no quotation.
        cit = cit_for((("BACKGROUND", bg), ("INTRODUCTION", "Cells matter.")))
        self.assertEqual((cit["status"], cit["excerpt"], cit["excerptSection"], cit["title"]),
                         ("no_short_excerpt", None, None, "Synthetic paper title"))
        self.assertEqual(cit["url"], "https://pubmed.ncbi.nlm.nih.gov/1000001/")
        # An unstructured abstract is still quoted.
        cit = cit_for(((None, bg),))
        self.assertEqual((cit["status"], cit["excerpt"], cit["excerptSection"]), ("available", bg, None))
        # Qualifiers stay intact and a long methods sentence is not replaced by background.
        long_one = " ".join("W%d" % i for i in range(40)) + "."
        cit = cit_for((("BACKGROUND", bg), ("METHODS", long_one)))
        self.assertEqual((cit["status"], cit["excerpt"]), ("no_short_excerpt", None))

    def test_excerpt_comes_from_one_section_and_skips_markup_that_changes_meaning(self):
        b, t = make_backend()
        t.pubmed["1000001"] = pubmed_xml("1000001", sections=(("BACKGROUND", "P &lt; 10<sup>-5</sup> in cells."),
                                                              ("RESULTS", "No effect was seen.")))
        cit = b.study("GDS9001")["citation"]
        self.assertEqual((cit["excerpt"], cit["excerptSection"]), ("No effect was seen.", "RESULTS"))
        b, t = make_backend()
        t.pubmed["1000001"] = pubmed_xml("1000001", sections=(("RESULTS", "x<sub>2</sub> was seen."),))
        cit = b.study("GDS9001")["citation"]
        self.assertEqual((cit["status"], cit["excerpt"]), ("available", None))

    def test_year_falls_back_to_medline_date(self):
        b, t = make_backend()
        t.pubmed["1000001"] = pubmed_xml("1000001").replace(b"<Year>2001</Year>", b"<MedlineDate>1999 Dec-2000 Jan</MedlineDate>")
        self.assertEqual(b.study("GDS9001")["citation"]["year"], 1999)

    def test_multiple_linked_papers_are_all_preserved(self):
        b, t = make_backend()
        s = b.study("GDS9010")
        self.assertEqual(s["pubmedIds"], ["1000001", "1000002"])
        self.assertEqual([(p["pmid"], p["primary"]) for p in s["papers"]], [("1000001", True), ("1000002", False)])
        self.assertEqual(s["papers"][1]["url"], "https://pubmed.ncbi.nlm.nih.gov/1000002/")
        self.assertEqual(s["citation"]["pmid"], "1000001")
        self.assertEqual(s["citation"]["linkedPaperCount"], 2)
        self.assertIn("does not say which paper", s["citation"]["note"])
        self.assertEqual(t.count("efetch"), 1)                     # only the primary is fetched
        c = b.compare("GDS9010", "GENEA", "P1", "GDS9010_1", "GDS9010_2")
        self.assertEqual(c["pubmedIds"], ["1000001", "1000002"])
        self.assertEqual(c["papers"], s["papers"])
        self.assertEqual(t.count("efetch"), 1)

    def test_parser_keeps_every_repeated_pubmed_field(self):
        p = gb.parse_soft_gz(gz(soft_text(pmid=["21926180", "22340758", "21926180"])), "GDS9001", gb.Limits())
        self.assertEqual(p.pubmed_ids, ["21926180", "22340758"])

    def test_partial_disagreement_is_not_attributed(self):
        b, t = make_backend()
        s = b.study("GDS9012")
        self.assertEqual(s["pubmedIds"], ["1000001"])
        self.assertEqual(sorted(s["unverifiedPubmedIds"]), ["1000003", "1000004"])
        self.assertEqual(sorted(p["pmid"] for p in s["unverifiedPapers"]), ["1000003", "1000004"])
        self.assertEqual(s["citation"]["pmid"], "1000001")
        self.assertEqual(t.count("efetch"), 1)

    def test_pubmed_wrong_identity_does_not_block_numbers(self):
        b, t = make_backend()
        r = b.compare("GDS9013", "GENEA", "P1", "GDS9013_1", "GDS9013_2")
        self.assertEqual(r["difference"], 6.0)
        self.assertEqual(r["citation"]["status"], "unavailable")
        self.assertEqual(r["citation"]["url"], "https://pubmed.ncbi.nlm.nih.gov/1000004/")

    def test_failed_lookup_is_retried_after_it_expires_but_not_every_toggle(self):
        now = [1_000_000.0]
        t = FakeTransport()
        b = gb.Backend(transport=t, clock=lambda: now[0])
        t.pubmed["1000001"] = gb.UpstreamTimeout("x")
        self.assertEqual(b.study("GDS9001")["citation"]["status"], "unavailable")
        b.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
        self.assertEqual(t.count("efetch"), 1)
        t.pubmed["1000001"] = pubmed_xml("1000001")
        now[0] += 60
        self.assertEqual(b.study("GDS9001")["citation"]["status"], "available")
        self.assertEqual(t.count("efetch"), 2)

    def test_bad_pmid_is_rejected_before_any_request(self):
        b, t = make_backend()
        for bad in ("../x", "12 3", "0", "", "1" * 11):
            err(self, b.citation, bad, status=500)
        self.assertEqual(t.calls, [])


class ComparisonMeaningTests(unittest.TestCase):
    def setUp(self):
        self.b, self.t = make_backend()

    def test_other_factors(self):
        r = self.b.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
        self.assertEqual((r["selectedFactor"], r["otherFactors"]), ("disease state", ["agent"]))
        self.assertIn("not adjusted", r["factorNote"])
        r = self.b.compare("GDS9001", "GENEA", "P1", "GDS9001_4", "GDS9001_5")
        self.assertEqual(r["otherFactors"], ["disease state"])
        self.assertIsInstance(r["otherFactors"], list)

    def test_no_other_factor_is_an_empty_list(self):
        t = self.t
        t.soft["GDS9001"] = gz(soft_text().replace("!subset_type = agent", "!subset_type = disease state"))
        r = self.b.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
        self.assertEqual(r["otherFactors"], [])

    def test_labels_and_wording(self):
        r = self.b.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
        self.assertEqual(r["valueType"], "count")
        self.assertNotIn("count", r["units"])
        self.assertIsNone(r["valueTransform"])
        self.assertIn("not a number of people", r["nMeaning"])
        self.assertIn("not independent replicates", r["nMeaning"])
        self.assertEqual(r["statistic"], "difference of observed group means of deposited sample values")
        self.assertEqual(r["design"], "unpaired")
        self.assertIn("higher", r["interpretation"])
        self.assertIn("12", r["interpretation"])
        self.assertIn("nothing about causes", r["interpretation"])
        self.assertEqual(r["difference"], 6.0)

    def test_source_reported_transform_is_kept(self):
        self.t.soft["GDS9001"] = gz(soft_text().replace("!dataset_value_type = count", "!dataset_value_type = log2 transformed"))
        r = self.b.compare("GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2")
        self.assertEqual(r["valueType"], "log2 transformed")
        self.assertEqual(r["valueTransform"], "log2 transformed")
        self.assertIn("source-reported", r["units"])

    def test_paired_uses_matched_individuals_only(self):
        r = self.b.compare("GDS9011", "GeneH", "P8", "GDS9011_1", "GDS9011_2", "paired")
        self.assertEqual(r["design"], "paired")
        p = r["paired"]
        self.assertEqual(p["nPairs"], 2)
        self.assertEqual(p["factor"], "individual")
        self.assertEqual(p["unpairedA"], [SAMPLES[2]])
        self.assertEqual(p["unpairedB"], [SAMPLES[5]])
        self.assertEqual(p["unusableIndividualSubsets"], 1)
        self.assertAlmostEqual(r["difference"], (0.1 - 0.001 + 0.2 - 2) / 2)
        self.assertEqual((r["a"]["n"], r["b"]["n"]), (2, 2))
        self.assertIn("paired", r["statistic"])
        ordinary = self.b.compare("GDS9011", "GeneH", "P8", "GDS9011_1", "GDS9011_2")
        self.assertEqual(ordinary["design"], "unpaired")
        self.assertEqual(ordinary["statistic"], "difference of observed group means of deposited sample values")
        self.assertEqual((ordinary["a"]["n"], ordinary["b"]["n"]), (3, 3))
        self.assertNotAlmostEqual(ordinary["difference"], r["difference"])
        self.assertNotIn("paired", ordinary)

    def test_conflicting_individual_assignments_reject_pairing_in_any_order(self):
        base = soft_text(accession="GDS9011")
        marker = "^DATASET = GDS9011\n!dataset_table_begin"

        def person(n, ids):
            return ("^SUBSET = GDS9011_%d\n!subset_dataset_id = GDS9011\n!subset_description = person %d\n"
                    "!subset_sample_id = %s\n!subset_type = individual\n" % (n, n, ",".join(ids)))
        p1, p2 = person(6, [SAMPLES[0], SAMPLES[3]]), person(7, [SAMPLES[0], SAMPLES[4]])   # sample 1 has two partners
        for blocks in (p1 + p2, p2 + p1):
            b, t = make_backend()
            t.soft["GDS9011"] = gz(base.replace(marker, blocks + marker))
            err(self, b.compare, "GDS9011", "GeneH", "P8", "GDS9011_1", "GDS9011_2", "paired",
                status=422, code="conflicting_pairing")
            self.assertEqual(b.compare("GDS9011", "GeneH", "P8", "GDS9011_1", "GDS9011_2")["design"], "unpaired")

    def test_paired_never_falls_back_to_the_ordinary_comparison(self):
        err(self, self.b.compare, "GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2", "paired", status=422, code="not_paired")
        err(self, self.b.compare, "GDS9001", "GENEA", "P1", "GDS9001_1", "GDS9001_2", "both", status=400, code="bad_parameter")

    def test_paired_pair_with_missing_value_is_left_out_and_reported(self):
        self.t.soft["GDS9011"] = gz(soft_text(accession="GDS9011", individuals=True).replace("P8\tGeneH\t0.1", "P8\tGeneH\tnull"))
        r = self.b.compare("GDS9011", "GeneH", "P8", "GDS9011_1", "GDS9011_2", "paired")
        self.assertEqual(r["paired"]["nPairs"], 1)
        self.assertEqual(r["paired"]["unusableIndividualSubsets"], 2)
        self.assertAlmostEqual(r["difference"], 0.2 - 2)


class HttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.backend, cls.t = make_backend()
        cls.server = srv.make_server("127.0.0.1", 0, cls.backend)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def req(self, path, method="GET", host=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            c.putrequest(method, path, skip_host=True)
            c.putheader("Host", host or "127.0.0.1:%d" % self.port)
            c.endheaders()
            r = c.getresponse()
            return r.status, dict(r.getheaders()), r.read()
        finally:
            c.close()

    def api(self, path):
        s, h, body = self.req(path)
        self.assertTrue(h["Content-Type"].startswith("application/json"))
        return s, json.loads(body)

    def test_binds_loopback_by_default(self):
        self.assertEqual(self.server.server_address[0], "127.0.0.1")

    def _first(self, sub, ext):
        d = os.path.join(WORKBENCH, sub)
        names = sorted(n for n in os.listdir(d) if n.endswith(ext))
        self.assertTrue(names, "no %s files in %s" % (ext, sub))
        return "/%s/%s" % (sub, names[0])

    def test_static_bundle_served(self):
        s, h, body = self.req("/")
        self.assertEqual(s, 200)
        self.assertTrue(h["Content-Type"].startswith("text/html"))
        with open(os.path.join(WORKBENCH, "index.html"), "rb") as fh:
            self.assertEqual(body, fh.read())
        self.assertEqual(self.req("/index.html")[0], 200)
        self.assertEqual(self.req("/styles.css")[0], 200)
        s, h, _ = self.req(self._first("js", ".js"))
        self.assertEqual(s, 200)
        self.assertTrue(h["Content-Type"].startswith("text/javascript"))
        s, h, _ = self.req(self._first("data", ".json"))
        self.assertEqual(s, 200)
        self.assertEqual(self.req("/", method="HEAD")[2], b"")

    def test_walkthrough_and_top_level_assets_served(self):
        for name, ctype in (("/lung.html", "text/html"), ("/styles.css", "text/css"), ("/index.html", "text/html")):
            s, h, body = self.req(name)
            self.assertEqual(s, 200, name)
            self.assertTrue(h["Content-Type"].startswith(ctype), name)
            with open(os.path.join(WORKBENCH, name.lstrip("/")), "rb") as fh:
                self.assertEqual(body, fh.read())
        # every local asset the pages reference is served
        import re
        for page in ("index.html", "lung.html"):
            with open(os.path.join(WORKBENCH, page), encoding="utf-8") as fh:
                text = fh.read()
            for ref in re.findall(r'(?:src|href)="([^"#:]+)"', text):
                ref = ref.lstrip("./") or "index.html"
                if "." not in ref.rsplit("/", 1)[-1]:
                    continue
                if os.path.exists(os.path.join(WORKBENCH, ref)):
                    self.assertEqual(self.req("/" + ref)[0], 200, ref)
        for p in ("/js/app.js", "/data/gsm3124387_alujb_subset.json"):
            self.assertEqual(self.req(p)[0], 200, p)

    def test_top_level_allowlist_is_presentation_only(self):
        for p in ("/package.json", "/README.md", "/server.py", "/geo_backend.py", "/.env", "/.hidden.html", "/-.html.bak",
                  "/a.html.py", "/tests.html/", "/x/y.html", "/lung.html/..", "/missing.html"):
            self.assertNotEqual(self.req(p)[0], 200, p)

    def test_api_exposes_paper_context_and_design(self):
        s, d = self.api("/api/study?accession=GDS9001")
        self.assertEqual(s, 200)
        self.assertEqual(d["citation"]["status"], "available")
        self.assertEqual(d["pubmedIds"], ["1000001"])
        s, d = self.api("/api/compare?accession=GDS9001&gene=GENEA&probe=P1&a=GDS9001_1&b=GDS9001_2")
        self.assertEqual(d["citation"]["pmid"], "1000001")
        self.assertEqual(d["otherFactors"], ["agent"])
        s, d = self.api("/api/compare?accession=GDS9001&gene=GENEA&probe=P1&a=GDS9001_1&b=GDS9001_2&design=paired")
        self.assertEqual((s, d["code"]), (422, "not_paired"))
        s, d = self.api("/api/compare?accession=GDS9001&gene=GENEA&probe=P1&a=GDS9001_1&b=GDS9001_2&design=x")
        self.assertEqual((s, d["code"]), (400, "bad_parameter"))

    def test_client_cannot_supply_a_paper_address(self):
        before = len(self.t.calls)
        for q in ("&pmid=1", "&paper=https://evil.example/x", "&citation=1"):
            s, d = self.api("/api/study?accession=GDS9001" + q)
            self.assertEqual((s, d["code"]), (400, "bad_parameter"))
        self.assertEqual(len(self.t.calls), before)

    def test_nothing_else_is_exposed(self):
        for p in ("/server.py", "/geo_backend.py", "/tests/test_server.py", "/README.md", "/package.json",
                  "/js/", "/js", "/data/", "/tests/", "/../server.py", "/js/../server.py", "/%2e%2e/server.py",
                  "/js/%2e%2e/server.py", "/..%2fserver.py", "/js/..%2fserver.py", "/%2Fetc/passwd", "//etc/passwd",
                  "/js\\..\\server.py", "/.git/config", "/js/.hidden.js", "/__pycache__/server.cpython-311.pyc",
                  "/index.html%00.js", "/api/other"):
            s, _, body = self.req(p)
            self.assertIn(s, (400, 404), p)
            self.assertNotIn(b"def ", body, p)

    def test_non_get_rejected(self):
        self.assertEqual(self.req("/api/studies?q=cancer", method="POST")[0], 405)

    def test_host_header_checked(self):
        self.assertEqual(self.req("/", host="evil.example")[0], 403)
        self.assertEqual(self.req("/", host="localhost:1")[0], 200)

    def test_api_studies(self):
        s, d = self.api("/api/studies?q=cancer")
        self.assertEqual(s, 200)
        self.assertEqual(d["studies"][0]["accession"], "GDS9001")
        for k in ("accession", "title", "summary", "organism", "sampleCount", "paperUrl", "studyUrl"):
            self.assertIn(k, d["studies"][0])
        s, d = self.api("/api/studies?q=zzzz+nothing")
        self.assertEqual((s, d["studies"]), (200, []))
        s, d = self.api("/api/studies")
        self.assertEqual((s, d["code"]), (400, "empty_query"))
        self.assertIsInstance(d["error"], str)

    def test_api_study_probes_compare(self):
        s, d = self.api("/api/study?accession=GDS9001")
        self.assertEqual(s, 200)
        for k in ("accession", "title", "organism", "sampleCount", "paperUrl", "studyUrl", "dataUrl", "sha256", "groups"):
            self.assertIn(k, d)
        self.assertEqual(sorted(d["groups"][0]), ["declared", "factor", "id", "label", "n", "overlaps"])
        s, d = self.api("/api/probes?accession=GDS9001&gene=geneb")
        self.assertEqual((s, len(d["probes"])), (200, 2))
        s, d = self.api("/api/compare?accession=GDS9001&gene=GENEA&probe=P1&a=GDS9001_1&b=GDS9001_2")
        self.assertEqual((s, d["difference"]), (200, 6.0))
        for k in ("accession", "title", "organism", "paperUrl", "studyUrl", "dataUrl", "sha256", "gene", "probe",
                  "statistic", "units", "a", "b", "difference"):
            self.assertIn(k, d)
        for side in ("a", "b"):
            for k in ("id", "label", "n", "mean", "samples"):
                self.assertIn(k, d[side])
        s, d = self.api("/api/compare?accession=GDS9001&gene=GENEB&a=GDS9001_1&b=GDS9001_2")
        self.assertEqual((s, d["code"]), (400, "probe_required"))
        s, d = self.api("/api/study?accession=GDS9999")
        self.assertEqual((s, d["code"]), (404, "study_not_found"))
        s, d = self.api("/api/study?accession=GDS9002")
        self.assertEqual(s, 422)

    def test_user_supplied_urls_and_extra_params_rejected(self):
        for p in ("/api/study?accession=GDS9001&url=http://evil.example/x",
                  "/api/study?accession=GDS9001&accession=GDS9002",
                  "/api/study?accession=https://evil.example/a.gz"):
            s, d = self.api(p)
            self.assertEqual(s, 400, p)
        self.assertFalse([u for u in self.t.calls if "evil" in u])

    def test_provider_failure_status(self):
        self.t.fail = gb.UpstreamHTTPError(500)
        s, d = self.api("/api/studies?q=uncached+topic")
        self.assertEqual((s, d["code"]), (502, "upstream_error"))
        self.t.fail = gb.UpstreamTimeout("x")
        s, d = self.api("/api/studies?q=another+uncached")
        self.assertEqual((s, d["code"]), (504, "upstream_timeout"))

    def test_busy_guard(self):
        old = self.server.slots
        self.server.slots = threading.BoundedSemaphore(1)
        self.server.slots.acquire()
        try:
            s, d = self.api("/api/studies?q=cancer")
            self.assertEqual((s, d["code"]), (503, "busy"))
        finally:
            self.server.slots = old


class StaticResolveTests(unittest.TestCase):
    def test_symlink_escape_blocked(self):
        import tempfile
        with tempfile.TemporaryDirectory() as outside, tempfile.TemporaryDirectory() as root:
            with open(os.path.join(outside, "secret.js"), "w") as fh:
                fh.write("secret")
            os.mkdir(os.path.join(root, "js"))
            try:
                os.symlink(os.path.join(outside, "secret.js"), os.path.join(root, "js", "link.js"))
            except (OSError, NotImplementedError):
                self.skipTest("symlinks unavailable")
            self.assertIsNone(srv.resolve_static(root, "/js/link.js"))


if __name__ == "__main__":
    unittest.main()
