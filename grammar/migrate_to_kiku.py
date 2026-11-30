#!/usr/bin/env python3
"""Convert Japanese sentences+ / Kaishi 1.5k notes to Kiku (click card) via AnkiConnect.

Native change-notetype (keeps cards, scheduling, review history, tags).
Usage: migrate_to_kiku.py '<anki search>' [--apply]
Without --apply: prints what would happen. Snapshot of source notes saved before converting.
"""
import json, sys, time, urllib.request, pathlib

URL = "http://127.0.0.1:8765"
OUT = pathlib.Path(__file__).with_name("snapshots")

def legacy(action, **params):
    r = json.load(urllib.request.urlopen(urllib.request.Request(
        URL, json.dumps({"action": action, "version": 6, "params": params}).encode())))
    if r.get("error"):
        raise SystemExit(f"{action}: {r['error']}")
    return r["result"]

def rpc(method, **params):
    body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
    r = json.load(urllib.request.urlopen(urllib.request.Request(
        URL + "/api/v1", json.dumps(body).encode(), {"Content-Type": "application/json"})))
    if "error" in r:
        raise SystemExit(f"{method}: {r['error']}")
    return r["result"]

KIKU_FIELDS = ['Expression', 'ExpressionFurigana', 'ExpressionReading', 'ExpressionAudio',
    'RelatedExpression', 'SelectionText', 'MainDefinition', 'DefinitionPicture', 'Sentence',
    'SentenceFurigana', 'SentenceTranslation', 'SentenceAudio', 'Picture', 'Glossary', 'Hint',
    'IsWordAndSentenceCard', 'IsClickCard', 'IsSentenceCard', 'IsAudioCard', 'PitchPosition',
    'PitchCategories', 'Frequency', 'FreqSort', 'MiscInfo']

# target Kiku field -> source field
MAPS = {
    "Japanese sentences+": {
        "fields": {
            "Expression": "VocabKanji", "ExpressionFurigana": "VocabFurigana",
            "ExpressionAudio": "VocabAudio", "MainDefinition": "VocabDef",
            "Sentence": "SentKanji", "SentenceFurigana": "SentFurigana",
            "SentenceTranslation": "SentEng", "SentenceAudio": "SentAudio",
            "Picture": "Image", "PitchPosition": "VocabPitchNum",
            "Frequency": "Frequency", "MiscInfo": "Notes",
        },
        "templates": {"Mining": "Recognition"},
    },
    "Kaishi 1.5k": {
        "fields": {
            "Expression": "Word", "ExpressionFurigana": "Word Furigana",
            "ExpressionReading": "Word Reading", "ExpressionAudio": "Word Audio",
            "MainDefinition": "Word Meaning", "Sentence": "Sentence",
            "SentenceFurigana": "Sentence Furigana", "SentenceTranslation": "Sentence Meaning",
            "SentenceAudio": "Sentence Audio", "Picture": "Picture",
            "Frequency": "Frequency", "MiscInfo": "Notes",
            # temporary: merged into MiscInfo after conversion, then cleared
            "Glossary": "Pitch Accent Notes",
        },
        "templates": {"Mining": "Card 1"},
    },
}

def notes_info(ids):
    out = []
    for i in range(0, len(ids), 400):
        out += legacy("notesInfo", notes=ids[i:i + 400])
    return out

def update_fields(updates):
    """updates: list of (note_id, {field: value})"""
    for i in range(0, len(updates), 200):
        acts = [{"action": "updateNoteFields", "params": {"note": {"id": nid, "fields": f}}}
                for nid, f in updates[i:i + 200]]
        res = legacy("multi", actions=acts)
        bad = [r for r in res if isinstance(r, dict) and r.get("error")]
        if bad:
            raise SystemExit(f"updateNoteFields errors: {bad[:3]}")

def main():
    query, apply = sys.argv[1], "--apply" in sys.argv
    ids = legacy("findNotes", query=query)
    infos = notes_info(ids)
    by_model = {}
    for n in infos:
        by_model.setdefault(n["modelName"], []).append(n)
    print(f"query {query!r}: {len(ids)} notes", {m: len(v) for m, v in by_model.items()})
    unknown = set(by_model) - set(MAPS) - {"Kiku"}
    if unknown:
        raise SystemExit(f"unexpected note types in scope: {unknown}")
    if not apply:
        return
    OUT.mkdir(exist_ok=True)
    snap = OUT / f"snapshot-{time.strftime('%Y%m%d-%H%M%S')}.json"
    snap.write_text(json.dumps(infos, ensure_ascii=False))
    print("snapshot:", snap)

    for model, notes in by_model.items():
        if model == "Kiku":
            continue
        m = MAPS[model]
        plan = rpc("notes.planConversion", source={"name": model}, target={"name": "Kiku"})
        fields = [{"target": t, "source": m["fields"].get(t)} for t in KIKU_FIELDS]
        templates = [{"target": e["target"], "source": m["templates"].get(e["target"])}
                     for e in plan["templates"]]
        nids = [str(n["noteId"]) for n in notes]
        for i in range(0, len(nids), 1000):
            r = rpc("notes.convert", ids=nids[i:i + 1000], target={"name": "Kiku"},
                    fields=fields, templates=templates, planToken=plan["token"])
            print(f"  {model}: converted {r['changedCount']}")

    # post-processing + verification
    after = {n["noteId"]: n for n in notes_info(ids)}
    updates, problems = [], []
    for n in infos:
        if n["modelName"] == "Kiku":
            continue
        a = after[n["noteId"]]
        if a["modelName"] != "Kiku":
            problems.append((n["noteId"], "not converted")); continue
        if len(a["cards"]) != len(n["cards"]) or set(a["cards"]) != set(n["cards"]):
            problems.append((n["noteId"], "card ids changed"))
        if set(a["tags"]) != set(n["tags"]):
            problems.append((n["noteId"], "tags changed"))
        for tgt, src in MAPS[n["modelName"]]["fields"].items():
            if a["fields"][tgt]["value"] != n["fields"][src]["value"]:
                problems.append((n["noteId"], f"{tgt}!={src}"))
        f = {"IsClickCard": "x"}
        if n["modelName"] == "Kaishi 1.5k":
            notes_v = n["fields"]["Notes"]["value"].strip()
            pan = n["fields"]["Pitch Accent Notes"]["value"].strip()
            f["MiscInfo"] = "<br>".join(x for x in (notes_v, pan) if x)
            f["Glossary"] = ""
        updates.append((n["noteId"], f))
    print("verification problems:", len(problems), problems[:10])
    if problems:
        raise SystemExit("stopping before post-processing; snapshot at " + str(snap))
    update_fields(updates)
    print("post-processed", len(updates), "notes (IsClickCard=x, Kaishi notes merged)")

if __name__ == "__main__":
    main()
