#!/usr/bin/env python3
"""Build the NativeGameMiner Kiku release package from the upstream release package.

Kiku's own `package` script exports a deck from a running Anki. This builds the same package
without Anki: it takes the upstream release `.apkg` (a valid Anki package) and replaces, from
this checkout's build output,

- the `Kiku` note type's Front, Back and Styling (`.anki-build/ngm/`, from `ngm-templates.ts`),
- its fields: `SentenceVideo` is added after `SentenceAudio` (sample notes get it empty),
- the `_kiku*` support files Kiku's `copy-anki-build` installs (`dist/`, `.anki-build/`).

`_kiku_plugin.*` keep the upstream defaults: a user's own plugin is theirs.

Usage: python3 ngm/package.py UPSTREAM.apkg OUT.apkg  (after build, generate-template and
ngm-templates). Standard library only.
"""

import json
import os
import shutil
import sqlite3
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
NOTE = os.path.dirname(HERE)
NEW_FIELD = "SentenceVideo"
AFTER_FIELD = "SentenceAudio"
FIELD_SEP = "\x1f"

# Support file -> where this checkout's build puts it (as `copy-anki-build` copies them).
BUILT_MEDIA = {
    "_kiku.js": "dist/_kiku.js",
    "_kiku_lazy.js": "dist/_kiku_lazy.js",
    "_kiku_libs.js": "dist/_kiku_libs.js",
    "_kiku_shared.js": "dist/_kiku_shared.js",
    "_kiku_worker.js": "dist/_kiku_worker.js",
    "_kiku.css": "dist/_kiku.css",
    "_kiku_front.html": ".anki-build/_kiku_front.html",
    "_kiku_back.html": ".anki-build/_kiku_back.html",
    "_kiku_style.css": ".anki-build/_kiku_style.css",
}


def read(rel):
    with open(os.path.join(NOTE, rel), "rb") as f:
        return f.read()


def patch_model(model):
    """Gives the Kiku model this build's templates and the SentenceVideo field."""
    tmpl = model["tmpls"][0]
    tmpl["qfmt"] = read(".anki-build/ngm/front.html").decode()
    tmpl["afmt"] = read(".anki-build/ngm/back.html").decode()
    model["css"] = read(".anki-build/ngm/style.css").decode()
    names = [f["name"] for f in model["flds"]]
    if NEW_FIELD in names:
        return None
    at = names.index(AFTER_FIELD) + 1
    field = dict(model["flds"][at - 1], name=NEW_FIELD)
    model["flds"].insert(at, field)
    for i, f in enumerate(model["flds"]):
        f["ord"] = i
    return at


def patch_collection(path):
    db = sqlite3.connect(path)
    (models_json,) = db.execute("select models from col").fetchone()
    models = json.loads(models_json)
    kiku = next(((mid, m) for mid, m in models.items() if m["name"] == "Kiku"), None)
    if kiku is None:  # the legacy collection.anki2 is a placeholder for old Anki versions
        db.close()
        return
    at = patch_model(kiku[1])
    db.execute("update col set models = ?", (json.dumps(models),))
    if at is not None:
        rows = db.execute("select id, flds from notes where mid = ?", (int(kiku[0]),)).fetchall()
        for nid, flds in rows:
            parts = flds.split(FIELD_SEP)
            parts.insert(at, "")
            db.execute("update notes set flds = ? where id = ?", (FIELD_SEP.join(parts), nid))
    db.commit()
    db.close()


def main(upstream, out):
    with tempfile.TemporaryDirectory() as tmp:
        with zipfile.ZipFile(upstream) as z:
            z.extractall(tmp)
        media = json.load(open(os.path.join(tmp, "media")))
        for entry, name in media.items():
            if name in BUILT_MEDIA:
                shutil.copyfile(os.path.join(NOTE, BUILT_MEDIA[name]), os.path.join(tmp, entry))
        missing = set(BUILT_MEDIA) - set(media.values())
        if missing:
            sys.exit(f"upstream package lacks {sorted(missing)}")
        for db in ("collection.anki21", "collection.anki2"):
            if os.path.exists(os.path.join(tmp, db)):
                patch_collection(os.path.join(tmp, db))
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            for name in sorted(os.listdir(tmp)):
                z.write(os.path.join(tmp, name), name)
    print(f"wrote {out}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
