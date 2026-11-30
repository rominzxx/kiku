#!/usr/bin/env python3
"""Apply Kiku-based templates and styling to Japanese Grammar Drill and Japanese Grammar MCQ."""

import json
import urllib.request

ANKI_CONNECT_URL = "http://localhost:8765"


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


COMMON_INCLUDES = """
<link rel="stylesheet" href="_kiku.css" id="kiku-css" />
<link rel="stylesheet" href="_kiku_plugin.css" id="kiku-css-plugin" />
<link href="_kiku.js" data-anki-include />
<link href="_kiku_libs.js" data-anki-include />
<link href="_kiku_shared.js" data-anki-include />
<link href="_kiku_lazy.js" data-anki-include />
<link href="_kiku_worker.js" data-anki-include />
<link href="_kiku_plugin.js" data-anki-include />
<link href="_kiku_db_main.tar" data-anki-include />
<link href="_kiku_db_main_manifest.json" data-anki-include />
<link href="_kiku-plugin-grammar-dict.json.gz" data-anki-include />
""".strip()

COMMON_FOOTER = """
<template id="kiku-error">
  <span>Failed to render card.</span>
  <span> <b>Error Name:</b> <span data-kiku-error-name></span> </span>
  <span> <b>Error Message:</b> <span data-kiku-error-message></span> </span>
  <span> <b>Error Cause:</b> <span data-kiku-error-cause></span> </span>
  <span>
    <b>Error Stack:</b><br />
    <pre
      data-kiku-error-stack
      style="white-space: pre-wrap; background: oklch(82% 0.189 84.429); color: oklch(41% 0.112 45.904); padding: 8px;"
    ></pre>
  </span>
</template>

<script>
  if (!window.renderErrorFallback) {
    window.renderErrorFallback = (error) => {
      sessionStorage.clear();
      Object.assign(document.body.style, {
        margin: 0,
        padding: 0,
        height: "100vh",
        width: "100vw",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        backgroundColor: "oklch(21.15% .012 254.09)",
        color: "oklch(71% .194 13.428)",
        textAlign: "center",
      });
      const errorTemplate = document.querySelector("#kiku-error");
      if (!(errorTemplate instanceof HTMLTemplateElement)) return;
      const fragment = errorTemplate.content.cloneNode(true);
      if (error instanceof Error) {
        const setText = (selector, value) => {
          const el = fragment.querySelector(selector);
          if (el) el.textContent = value;
        };
        setText("[data-kiku-error-name]", error.name);
        setText("[data-kiku-error-message]", error.message);
        setText("[data-kiku-error-cause]", String(error.cause ?? "N/A"));
        setText("[data-kiku-error-stack]", error.stack ?? "");
      }
      document.body.replaceChildren(fragment);
    };
  }
</script>

<script type="module" id="kiku-script">
  import "./_kiku.js";
</script>
""".strip()


def build_template(side: str, mode: str, data_field_name: str) -> str:
    is_front = side == "front"
    sentence_flag = '<template data-field="IsSentenceCard">x</template>' if is_front else '<template data-field="IsSentenceCard"></template>'
    expr_furi = "" if is_front else "{{GrammarPoint}}"
    main_def = "" if is_front else "{{Meaning}}"

    return f"""<!-- Kiku Grammar Template ({mode} / {side}) -->
<kiku-host-anki
  id="kiku-host"
  side="{side}"
  data-theme="light"
  data-theme-dark="dark"
></kiku-host-anki>
<div
  id="kiku-root"
  part="root"
  data-kiku-cloak
  data-side="{side}"
  data-theme="light"
  data-theme-dark="dark"
  data-blur-nsfw="true"
  data-picture-on-front="false"
  data-mod-vertical="false"
></div>

{COMMON_INCLUDES}

<template id="anki-fields">
  <template data-field="GrammarMode">{mode}</template>
  <template data-field="GrammarPoint">{{{{GrammarPoint}}}}</template>
  <template data-field="Meaning">{{{{Meaning}}}}</template>
  <template data-field="Formation">{{{{Formation}}}}</template>
  <template data-field="Level">{{{{Level}}}}</template>
  <template data-field="{data_field_name}">{{{{{data_field_name}}}}}</template>
  <template data-field="Notes">{{{{Notes}}}}</template>

  <template data-field="Expression">{{{{GrammarPoint}}}}</template>
  <template data-field="ExpressionFurigana">{expr_furi}</template>
  <template data-field="ExpressionReading"></template>
  <template data-field="ExpressionAudio"></template>
  <template data-field="RelatedExpression"></template>
  <template data-field="SelectionText"></template>
  <template data-field="MainDefinition">{main_def}</template>
  <template data-field="DefinitionPicture"></template>
  <template data-field="Sentence"></template>
  <template data-field="SentenceFurigana"></template>
  <template data-field="SentenceTranslation"></template>
  <template data-field="SentenceAudio"></template>
  <template data-field="Picture"></template>
  <template data-field="Glossary"></template>
  <template data-field="Hint"></template>
  <template data-field="IsWordAndSentenceCard"></template>
  <template data-field="IsClickCard"></template>
  {sentence_flag}
  <template data-field="IsAudioCard"></template>
  <template data-field="PitchPosition"></template>
  <template data-field="PitchCategories"></template>
  <template data-field="Frequency"></template>
  <template data-field="FreqSort"></template>
  <template data-field="MiscInfo"></template>
  <template data-field="Tags">{{{{Level}}}} {{{{Tags}}}}</template>
  <template data-field="CardID">{{{{CardID}}}}</template>
  <template data-field="furigana:ExpressionFurigana"></template>
  <template data-field="kana:ExpressionFurigana"></template>
  <template data-field="furigana:Sentence"></template>
  <template data-field="kanji:Sentence"></template>
  <template data-field="furigana:SentenceFurigana"></template>
  <template data-field="kana:SentenceFurigana"></template>
</template>

{COMMON_FOOTER}
"""


def main():
    kiku_css = ac("modelStyling", modelName="Kiku")["css"]

    for model_name, tpl_name, mode, field_name in [
        ("Japanese Grammar Drill", "Arrangement", "drill", "Examples"),
        ("Japanese Grammar MCQ", "MCQ", "mcq", "Items"),
    ]:
        ac("updateModelStyling", model={"name": model_name, "css": kiku_css})
        ac(
            "updateModelTemplates",
            model={
                "name": model_name,
                "templates": {
                    tpl_name: {
                        "Front": build_template("front", mode, field_name),
                        "Back": build_template("back", mode, field_name),
                    }
                },
            },
        )
        print(f"Updated {model_name} ({tpl_name})")


if __name__ == "__main__":
    main()
