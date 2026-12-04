# Automics Workbench

Trace biology claims back to public lab data. Automics Workbench links published
studies to the measurements available for a specific comparison and shows
where those data stop.

## Try the hosted demo

Open the [lung cancer walkthrough](https://zcz718.github.io/automics-workbench/lung.html).
It checks the SHA-256 digest of a bundled subset of public CAGE data and shows
what is available to check about a reported link between a repeat and LIN28B.
Use the two hypothetical RNA records to see how the evidence check changes.
The [handoff viewer](https://zcz718.github.io/automics-workbench/handoff.html)
opens a saved Workbench project file locally in your browser.

## Run the full app

Clone this repository. From the repository root, use Python 3.11 or newer.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --no-index --no-deps dist/automics-0.4.0-py3-none-any.whl
python -m automics --version
python workbench/server.py --port 8767
```

Open <http://127.0.0.1:8767/>. Live study search requires internet access to
NCBI GEO and PubMed. To try a complete route, open the featured EGLN3 kidney
cancer question, then the worked comparison in GDS507. Switch to **Nerdy** to
inspect sample values, select the checked package action, and download the ZIP.
Extract it and open `04_reports/handoff.json` in the handoff viewer.

The [Workbench guide](workbench/README.md) documents the comparison, the
handoff, and the source data for the saved lung example.

## Tests

Run from the repository root after installing the bundled wheel. Node 18 or
newer is required for the JavaScript suite.

```sh
node --test workbench/tests/*.test.js
python -m unittest discover -s workbench/tests -p 'test_*.py'
```

## Built with Kiro

The root [`.kiro/`](.kiro/) directory contains the two feature specifications,
steering documents, and a file-save test hook. The two
[`skills/`](skills/) directories let Kiro CLI resume from a generated
handoff in Daily or Nerdy mode.

## Prior work and licensing

The Workbench application in this submission was developed for Kiroween 2026.
The Automics research CLI predates the Workbench. Its earlier
`0.3.2.dev1` baseline was frozen at `kiroween-base-0.3.2.dev1`
(`6d5863d`). The Workbench uses a subsequent `0.4.0` build of that library
for handoff validation. The [matching source distribution](dist/automics-0.4.0.tar.gz)
and [wheel](dist/automics-0.4.0-py3-none-any.whl) are bundled in this repository.
The code is licensed under the [MIT License](LICENSE).
