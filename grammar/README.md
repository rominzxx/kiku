# Grammar cards and plugin

The Kiku plugin and scripts behind these note types: Japanese Grammar Drill, Japanese Grammar
MCQ, and Kaishi 1.5k / Japanese sentences+ converted to Kiku. They are kept here as they run in
Anki. They are not part of the Kiku build.

| File | What it does |
|---|---|
| `_kiku_plugin.js`, `_kiku_plugin.css` | The Kiku plugin installed in `collection.media`: a show-sentence button (and `S` key) on IsClickCard fronts, word lookup on sentences, and the grammar card UI (ExternalLinks, lookup sheet). |
| `apply_grammar_kiku_templates.py` | Applies Kiku-based templates and styling to the Japanese Grammar Drill and Japanese Grammar MCQ note types, via AnkiConnect. |
| `build_grammar_dict.py` | Builds the offline dictionary the plugin reads, `_kiku-plugin-grammar-dict.json.gz`, from NativeGameMiner's `dictionaries.db` (JMdict/Jitendex, CC-BY-SA). The generated file is not committed. Paths can be overridden with `GRAMMAR_DICT_DB`, `GRAMMAR_MEDIA_OUT` and `GRAMMAR_BACKUP_OUT`. |
| `migrate_to_kiku.py` | Converts Japanese sentences+ / Kaishi 1.5k notes to Kiku, keeping cards and review history: `migrate_to_kiku.py '<search>' [--apply]`. |
| `kaishi_pitch.py` | Parses Kaishi 1.5k pitch-accent HTML into Kiku downstep positions. |

The plugin's older inline video player reads a `<video>` from Picture or SentenceAudio. Cards
mined by NativeGameMiner put their clip in the `SentenceVideo` field instead, and that field
plays through Kiku itself.
