/**
 * Writes the note type's final Front, Back and Styling (as `update-note-type` sends them to
 * Anki) into `.anki-build/ngm/`, for `ngm/package.py` to put in the release package.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  generateCssVars,
  generateCssVarsDark,
  getCssVar,
  getCssVarDark,
} from "#/src/lib/config.js";
import { defaultConfig } from "#/src/lib/default-config.js";
import { paths } from "#/tools/paths.ts";

function applyDataAttributes(template: string) {
  return template
    .replaceAll("__DATA_THEME__", defaultConfig.theme)
    .replaceAll("__DATA_THEME_DARK__", defaultConfig.themeDark)
    .replace("__DATA_BLUR_NSFW__", defaultConfig.blurNsfw.toString())
    .replace("__DATA_PICTURE_ON_FRONT__", defaultConfig.pictureOnFront.toString())
    .replace("__DATA_MOD_VERTICAL__", defaultConfig.modVertical.toString());
}

function buildStyle(styleSrc: string) {
  return styleSrc
    .replace("/* __CSS_VARIABLE__ */", generateCssVars(getCssVar(defaultConfig)))
    .replace("/* __CSS_VARIABLE_DARK__ */", generateCssVarsDark(getCssVarDark(defaultConfig)));
}

const out = join(paths["@/.anki-build/"], "ngm");
await mkdir(out, { recursive: true });
const [front, back, style] = await Promise.all([
  readFile(paths["@/.anki-build/_kiku_front.html"], "utf8"),
  readFile(paths["@/.anki-build/_kiku_back.html"], "utf8"),
  readFile(paths["@/.anki-build/_kiku_style.css"], "utf8"),
]);
await Promise.all([
  writeFile(join(out, "front.html"), applyDataAttributes(front)),
  writeFile(join(out, "back.html"), applyDataAttributes(back)),
  writeFile(join(out, "style.css"), buildStyle(style)),
]);
console.log(`✅ Wrote note type templates to ${out}`);
