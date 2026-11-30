#!/usr/bin/env python3
"""Build compact offline JMdict dictionary (_kiku-plugin-grammar-dict.json.gz) for Kiku Grammar cards."""

import gzip
import json
import os
import re
import sqlite3
import urllib.request

ANKI_CONNECT_URL = "http://localhost:8765"
# Override with GRAMMAR_DICT_DB, GRAMMAR_MEDIA_OUT and GRAMMAR_BACKUP_OUT.
DICT_DB_PATH = os.environ.get(
    "GRAMMAR_DICT_DB",
    os.path.expanduser("~/.local/share/nativegameminer/dictionaries.db"),
)
MEDIA_OUT = os.environ.get(
    "GRAMMAR_MEDIA_OUT",
    os.path.expanduser(
        "~/snap/anki-desktop/common/ユーザー 1/collection.media/_kiku-plugin-grammar-dict.json.gz"
    ),
)
BACKUP_OUT = os.environ.get(
    "GRAMMAR_BACKUP_OUT",
    os.path.expanduser("~/anki-backups/kiku/_kiku-plugin-grammar-dict.json.gz"),
)


def ac(action, **params):
    req = urllib.request.Request(
        ANKI_CONNECT_URL,
        data=json.dumps({"action": action, "version": 6, "params": params}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req) as resp:
        res = json.loads(resp.read())
    if res.get("error"):
        raise RuntimeError(res["error"])
    return res["result"]


def extract_glosses(gloss_json):
    try:
        data = json.loads(gloss_json)
    except Exception:
        return []
    out = []

    def collect_li(c):
        if isinstance(c, str):
            s = c.strip()
            if s and s not in out:
                out.append(s)
        elif isinstance(c, dict):
            if c.get("tag") == "li" and isinstance(c.get("content"), str):
                s = c["content"].strip()
                if s and s not in out:
                    out.append(s)
            else:
                collect_li(c.get("content"))
        elif isinstance(c, list):
            for x in c:
                collect_li(x)

    def walk(node):
        if isinstance(node, dict):
            if node.get("data", {}).get("content") == "glossary":
                collect_li(node.get("content"))
                return
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(data)
    return out[:5]


def collect_grammar_candidates():
    nids = ac("findNotes", query='"deck:[1] Grammar"')
    notes = ac("notesInfo", notes=nids)
    jp_lines = []
    for n in notes:
        for f in ["GrammarPoint", "Formation", "Examples", "Items"]:
            if f in n["fields"]:
                txt = re.sub(r"\[[^\]]+\]", "", n["fields"][f]["value"])
                txt = re.sub(r"<[^>]+>", " ", txt)
                jp_lines.append(txt)
    full_jp = "\n".join(jp_lines)
    substrs = set()
    deinflect_endings = [
        "る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む",
        "い", "われる", "られる", "せる", "させる", "する", "くる",
    ]
    for line in full_jp.splitlines():
        line = line.strip()
        length = len(line)
        for i in range(length):
            for j in range(i + 1, min(length + 1, i + 13)):
                s = line[i:j].strip()
                if not s:
                    continue
                substrs.add(s)
                if len(s) <= 8:
                    for end in deinflect_endings:
                        substrs.add(s + end)
    return substrs, len(notes)


def main():
    substrs, note_count = collect_grammar_candidates()
    print(f"Collected {len(substrs)} candidate substrings from {note_count} grammar notes")

    conn = sqlite3.connect(DICT_DB_PATH)
    cur = conn.cursor()
    cur.execute(
        "SELECT expression, reading, def_tags, term_tags, score, glossary "
        "FROM term WHERE dict_id=1 AND def_tags != 'forms' ORDER BY score DESC"
    )

    terms = {}
    readings = {}
    for expr, read, dtags, ttags, score, gloss in cur:
        in_corpus = expr in substrs or (read and read in substrs)
        if score > 0 or in_corpus:
            g = extract_glosses(gloss)
            if not g:
                continue
            pos = " ".join(t for t in dtags.split() if not t.isdigit())
            senses = terms.setdefault(expr, [])
            if len(senses) < 3:
                senses.append([read or "", pos, g])
            if read and read != expr and ((read in substrs) or score > 500):
                rlist = readings.setdefault(read, [])
                if expr not in rlist and len(rlist) < 6:
                    rlist.append(expr)

    payload = {"terms": terms, "readings": readings}
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    comp = gzip.compress(raw, compresslevel=9)

    for path in (MEDIA_OUT, BACKUP_OUT):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(comp)

    print(
        f"Wrote {len(terms)} terms and {len(readings)} readings "
        f"(raw {len(raw)/1024:.1f} KB -> gzipped {len(comp)/1024:.1f} KB)"
    )


if __name__ == "__main__":
    main()
