/**
 * Kiku plugin:
 * 1. "Show sentence" button (and S key) on the front of IsClickCard vocab cards.
 * 2. Inline video playback with blurred ambient canvas on the back of cards
 *    that contain a <video> in Picture or SentenceAudio.
 * 3. Kiku-powered Grammar Drill & Grammar MCQ UI + offline word lookup
 *    (JMdict + Kiku collection cards + Kanji DB) when GrammarMode is set.
 *
 * Source copy: ~/anki-backups/kiku/_kiku_plugin.js
 * @import { KikuPlugin } from "#/plugins/plugin-types";
 */

/* ═══════════════════════════════════════════════════════════════════════════
 * 1. VOCAB CARD FEATURES (IsClickCard + Inline Video)
 * ═══════════════════════════════════════════════════════════════════════════ */

const AUTOPLAY_ON_BACK = true;
const AMBIENT_FPS = 15;
const AMBIENT_W = 64;
const AMBIENT_H = 36;
const CONTAINER_POLL_TIMEOUT_MS = 2000;

function extractFirstVideo(doc) {
  for (const v of doc.querySelectorAll("video")) {
    const src = (
      v.getAttribute("src") ||
      v.querySelector("source[src]")?.getAttribute("src") ||
      ""
    ).trim();
    if (src) {
      return {
        src,
        poster: (v.getAttribute("poster") || "").trim(),
      };
    }
  }
  return null;
}

function parseCardVideo(pictureHtml, sentenceAudioHtml) {
  const parser = new DOMParser();
  let videoSrc = "";
  let posterSrc = "";

  if (pictureHtml) {
    const picDoc = parser.parseFromString(pictureHtml, "text/html");
    const picVideo = extractFirstVideo(picDoc);
    if (picVideo) {
      videoSrc = picVideo.src;
      posterSrc = picVideo.poster;
    }
    const img = picDoc.querySelector("img[src]");
    const imgSrc = (img?.getAttribute("src") || "").trim();
    if (imgSrc) {
      posterSrc = imgSrc;
    }
  }

  if (!videoSrc && sentenceAudioHtml) {
    const audioDoc = parser.parseFromString(sentenceAudioHtml, "text/html");
    const audioVideo = extractFirstVideo(audioDoc);
    if (audioVideo) {
      videoSrc = audioVideo.src;
      if (!posterSrc && audioVideo.poster) {
        posterSrc = audioVideo.poster;
      }
    }
  }

  return { videoSrc, posterSrc };
}

function hasSentenceAudio(sentenceAudioHtml) {
  if (!sentenceAudioHtml) return false;
  const stripped = sentenceAudioHtml.replace(/<[^>]*>/g, "").trim();
  if (stripped.length > 0) return true;
  const doc = new DOMParser().parseFromString(sentenceAudioHtml, "text/html");
  return Boolean(doc.querySelector("a, audio"));
}

function isEditableTarget(e) {
  const el = e.composedPath?.()[0] ?? e.target;
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function mountInlineVideo(ctx, $general) {
  const { $ankiFields } = ctx;

  const { videoSrc, posterSrc } = parseCardVideo(
    $ankiFields.Picture,
    $ankiFields.SentenceAudio,
  );
  if (!videoSrc) return;

  let disposed = false;
  let findRafId = 0;
  let detachLayer = null;
  const startTime = performance.now();

  const getKikuRoot = () => {
    if ($general.root instanceof HTMLElement) return $general.root;
    const root = document.querySelector("#kiku-host")?.shadowRoot?.querySelector("#kiku-root");
    return root instanceof HTMLElement ? root : null;
  };

  const attachVideoLayer = (container) => {
    if (disposed) return;

    for (const existing of container.querySelectorAll(".ngm-video-layer")) {
      existing.remove();
    }

    const hasPicture =
      Boolean(container.getAttribute("data-has-picture")) &&
      Boolean(container.querySelector(".picture-field img"));
    const addedHasVideoClass = !hasPicture;
    if (addedHasVideoClass) {
      container.classList.add("ngm-has-video");
    }

    const layer = document.createElement("div");
    layer.className = "ngm-video-layer";

    const canvas = document.createElement("canvas");
    canvas.className = "ngm-ambient";
    canvas.width = AMBIENT_W;
    canvas.height = AMBIENT_H;
    canvas.setAttribute("aria-hidden", "true");

    const video = document.createElement("video");
    video.className = "ngm-video";
    video.src = videoSrc;
    video.controls = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.preload = "metadata";
    if (posterSrc) {
      video.poster = posterSrc;
    }

    layer.append(canvas, video);
    container.append(layer);

    const ctx2d = canvas.getContext("2d");
    const useRVFC =
      typeof video.requestVideoFrameCallback === "function" &&
      typeof video.cancelVideoFrameCallback === "function";
    const frameIntervalMs = 1000 / Math.max(1, AMBIENT_FPS);

    let ambientReady = false;
    let loopActive = false;
    let vfcId = 0;
    let rafId = 0;
    let lastDraw = 0;

    const drawAmbientFrame = () => {
      if (!ctx2d || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return false;
      }
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const cw = canvas.width;
      const ch = canvas.height;
      const videoAspect = vw / vh;
      const canvasAspect = cw / ch;
      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;
      if (videoAspect > canvasAspect) {
        sw = vh * canvasAspect;
        sx = (vw - sw) / 2;
      } else if (videoAspect < canvasAspect) {
        sh = vw / canvasAspect;
        sy = (vh - sh) / 2;
      }
      try {
        ctx2d.drawImage(video, sx, sy, sw, sh, 0, 0, cw, ch);
      } catch {
        return false;
      }
      if (!ambientReady) {
        ambientReady = true;
        canvas.classList.add("ngm-ambient-ready");
      }
      return true;
    };

    const stopAmbientLoop = () => {
      loopActive = false;
      if (vfcId && useRVFC) {
        video.cancelVideoFrameCallback(vfcId);
        vfcId = 0;
      }
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const scheduleNextFrame = () => {
      if (!loopActive || disposed || video.paused || video.ended) {
        loopActive = false;
        return;
      }
      if (useRVFC) {
        vfcId = video.requestVideoFrameCallback(onFrame);
      } else {
        rafId = requestAnimationFrame(onFrame);
      }
    };

    const onFrame = (now) => {
      vfcId = 0;
      rafId = 0;
      if (!loopActive || disposed || video.paused || video.ended) {
        loopActive = false;
        return;
      }
      if (lastDraw === 0 || now - lastDraw >= frameIntervalMs) {
        if (drawAmbientFrame()) {
          lastDraw = now;
        }
      }
      scheduleNextFrame();
    };

    const startAmbientLoop = () => {
      if (disposed || loopActive || video.paused || video.ended) return;
      loopActive = true;
      lastDraw = 0;
      if (drawAmbientFrame()) {
        lastDraw = performance.now();
      }
      scheduleNextFrame();
    };

    const onSeeked = () => {
      if (ambientReady) drawAmbientFrame();
    };

    const stopProp = (e) => e.stopPropagation();
    layer.addEventListener("click", stopProp);
    layer.addEventListener("touchend", stopProp);

    video.addEventListener("play", startAmbientLoop);
    video.addEventListener("playing", startAmbientLoop);
    video.addEventListener("pause", stopAmbientLoop);
    video.addEventListener("ended", stopAmbientLoop);
    video.addEventListener("seeked", onSeeked);

    let autoplayTried = false;
    const tryAutoplay = () => {
      if (disposed || autoplayTried || !video.isConnected) return;
      autoplayTried = true;
      const p = video.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {});
      }
    };

    const shouldAutoplay = AUTOPLAY_ON_BACK && !hasSentenceAudio($ankiFields.SentenceAudio);
    if (shouldAutoplay) {
      if (video.readyState >= 1) {
        tryAutoplay();
      } else {
        video.addEventListener("loadedmetadata", tryAutoplay, { once: true });
      }
    }

    const onKeyDown = (e) => {
      if (!video.isConnected) {
        detachLayer?.();
        return;
      }
      if (
        e.code === "KeyV" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        !e.repeat &&
        !isEditableTarget(e)
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (video.paused || video.ended) {
          const p = video.play();
          if (p && typeof p.catch === "function") {
            p.catch(() => {});
          }
        } else {
          video.pause();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown, true);

    detachLayer = () => {
      stopAmbientLoop();
      video.pause();
      document.removeEventListener("keydown", onKeyDown, true);
      layer.removeEventListener("click", stopProp);
      layer.removeEventListener("touchend", stopProp);
      video.removeEventListener("play", startAmbientLoop);
      video.removeEventListener("playing", startAmbientLoop);
      video.removeEventListener("pause", stopAmbientLoop);
      video.removeEventListener("ended", stopAmbientLoop);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("loadedmetadata", tryAutoplay);
      layer.remove();
      if (addedHasVideoClass) {
        container.classList.remove("ngm-has-video");
      }
    };
  };

  const tryFindContainer = () => {
    if (disposed) return;
    const root = getKikuRoot();
    if (!root) {
      if (performance.now() - startTime < CONTAINER_POLL_TIMEOUT_MS) {
        findRafId = requestAnimationFrame(tryFindContainer);
      }
      return;
    }

    if (!root.matches('#kiku-root[data-side="back"]')) {
      return;
    }

    const container = root.querySelector(".picture-field-container");
    if (container instanceof HTMLElement) {
      attachVideoLayer(container);
      return;
    }

    if (performance.now() - startTime < CONTAINER_POLL_TIMEOUT_MS) {
      findRafId = requestAnimationFrame(tryFindContainer);
    }
  };

  tryFindContainer();

  return () => {
    disposed = true;
    if (findRafId) {
      cancelAnimationFrame(findRafId);
      findRafId = 0;
    }
    detachLayer?.();
    detachLayer = null;
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 2. GRAMMAR DICTIONARY, DEINFLECTOR & TOKENIZER
 * ═══════════════════════════════════════════════════════════════════════════ */

const DICT_FILENAME = "_kiku-plugin-grammar-dict.json.gz";
const PART_COLORS = ["#4285f4", "#ea4335", "#34a853", "#fbbc04", "#a142f4"];

async function loadGrammarDict(assetsPath) {
  globalThis.KIKU ??= {};
  if (globalThis.KIKU.grammarDict) return globalThis.KIKU.grammarDict;
  if (!globalThis.KIKU.grammarDictPromise) {
    globalThis.KIKU.grammarDictPromise = (async () => {
      const base = assetsPath || window.location.origin;
      const res = await fetch(`${base}/${DICT_FILENAME}`, { cache: "force-cache" });
      if (!res.ok) throw new Error(`Failed to load ${DICT_FILENAME}: ${res.status}`);
      const ds = new DecompressionStream("gzip");
      const decompressed = new Response(res.body.pipeThrough(ds));
      const data = await decompressed.json();
      globalThis.KIKU.grammarDict = data;
      return data;
    })();
  }
  return globalThis.KIKU.grammarDictPromise;
}

const DEINFLECT_RULES = [
  // Polite & auxiliaries
  ["ませんでした", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む", "する", "くる"]],
  ["ましょう", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む", "する", "くる"]],
  ["ました", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む", "する", "くる"]],
  ["ません", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む", "する", "くる"]],
  ["ます", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む", "する", "くる"]],
  // Te-form compounds
  ["ています", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  ["ていた", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  ["ている", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  ["ていく", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  ["てくる", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  ["ておく", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  ["てみる", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  ["てしまう", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  // Negative / past
  ["なかった", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む", "い"]],
  ["なくて", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む", "い"]],
  ["ない", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む", "い"]],
  ["られる", ["る"]],
  ["させる", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  ["れる", ["う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  ["せる", ["う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"]],
  // Ta / Te sound changes
  ["って", ["う", "つ", "る"]],
  ["った", ["う", "つ", "る"]],
  ["んで", ["ぬ", "ぶ", "む"]],
  ["んだ", ["ぬ", "ぶ", "む"]],
  ["いて", ["く"]],
  ["いた", ["く"]],
  ["いで", ["ぐ"]],
  ["いだ", ["ぐ"]],
  ["して", ["す", "する"]],
  ["した", ["す", "する"]],
  ["きて", ["くる"]],
  ["きた", ["くる"]],
  ["て", ["る", "い"]],
  ["た", ["る"]],
  // Conditionals & volitional
  ["たら", ["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む", "い"]],
  ["れば", ["る"]],
  ["えば", ["う"]],
  ["けば", ["く"]],
  ["げば", ["ぐ"]],
  ["せば", ["す"]],
  ["てば", ["つ"]],
  ["ねば", ["ぬ"]],
  ["べば", ["ぶ"]],
  ["めば", ["む"]],
  ["よう", ["る"]],
  // Adjectives
  ["かった", ["い"]],
  ["くない", ["い"]],
  ["くて", ["い"]],
  ["く", ["い"]],
  ["さ", ["い", ""]],
];

const GODAN_I_TO_U = {
  "い": "う",
  "き": "く",
  "ぎ": "ぐ",
  "し": "す",
  "ち": "つ",
  "に": "ぬ",
  "び": "ぶ",
  "み": "む",
  "り": "る",
};

const GODAN_A_TO_U = {
  "わ": "う",
  "か": "く",
  "が": "ぐ",
  "さ": "す",
  "た": "つ",
  "な": "ぬ",
  "ば": "ぶ",
  "ま": "む",
  "ら": "る",
};

function generateDeinflections(word) {
  const results = [word];
  const seen = new Set([word]);
  const add = (w) => {
    if (w && w.length > 0 && !seen.has(w)) {
      seen.add(w);
      results.push(w);
    }
  };

  // Strip i-stem polite suffixes directly
  for (const [suffix, endings] of DEINFLECT_RULES) {
    if (word.endsWith(suffix) && word.length > suffix.length) {
      const stem = word.slice(0, -suffix.length);
      for (const end of endings) {
        add(stem + end);
      }
      // Handle i-stem -> godan dictionary form (e.g. 行きます -> 行く)
      const lastChar = stem.slice(-1);
      if (GODAN_I_TO_U[lastChar]) {
        add(stem.slice(0, -1) + GODAN_I_TO_U[lastChar]);
      }
      if (GODAN_A_TO_U[lastChar]) {
        add(stem.slice(0, -1) + GODAN_A_TO_U[lastChar]);
      }
    }
  }

  // Direct i-stem / a-stem (e.g. 書き -> 書く, 買わ -> 買う)
  if (word.length >= 2) {
    const last = word.slice(-1);
    if (GODAN_I_TO_U[last]) add(word.slice(0, -1) + GODAN_I_TO_U[last]);
    if (GODAN_A_TO_U[last]) add(word.slice(0, -1) + GODAN_A_TO_U[last]);
  }

  // Suru noun stripping (e.g. 勉強する -> 勉強)
  if (word.endsWith("する") && word.length > 2) add(word.slice(0, -2));
  if (word.endsWith("した") && word.length > 2) add(word.slice(0, -2));
  if (word.endsWith("して") && word.length > 2) add(word.slice(0, -2));

  return results;
}

function lookupWordInDict(dict, surface) {
  if (!dict || !surface) return [];
  const candidates = generateDeinflections(surface);
  const out = [];
  const seenExpr = new Set();

  for (const cand of candidates) {
    const termEntries = dict.terms?.[cand];
    if (termEntries) {
      for (const [reading, pos, glosses] of termEntries) {
        const key = `${cand}|${reading}`;
        if (!seenExpr.has(key)) {
          seenExpr.add(key);
          out.push({ expression: cand, reading, pos, glosses, matchedFrom: cand !== surface ? surface : null });
        }
      }
    }
    const readingRefs = dict.readings?.[cand];
    if (readingRefs) {
      for (const expr of readingRefs) {
        const refEntries = dict.terms?.[expr];
        if (!refEntries) continue;
        for (const [reading, pos, glosses] of refEntries) {
          const key = `${expr}|${reading}`;
          if (!seenExpr.has(key)) {
            seenExpr.add(key);
            out.push({ expression: expr, reading, pos, glosses, matchedFrom: cand !== surface ? surface : null });
          }
        }
      }
    }
  }
  return out.slice(0, 6);
}

const KANJI_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF々]/;
const JP_CHAR_RE = /[\u3040-\u309F\u30A0-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF々ー]/;
const PARTICLES = new Set(["は", "が", "を", "に", "へ", "で", "と", "や", "の", "も", "か", "ね", "よ", "わ", "ぞ", "さ"]);

function stripHtmlAndDecode(rawHtml) {
  return String(rawHtml || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<div>/gi, "\n")
    .replace(/<\/div>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function htmlToCleanText(rawHtml) {
  return String(rawHtml || "")
    .replace(/<(?:br|hr)\s*\/?>/gi, " ")
    .replace(/<\/(?:p|div|li|ul|ol|h[1-6]|tr|td|th|blockquote)>/gi, " ")
    .replace(/<\/(?:b|strong|i|em|span)>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function renderFuriganaHtml(text) {
  return String(text || "").replace(
    /([\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF々]+)\[([^\]]+?)\]/g,
    "<ruby>$1<rt>$2</rt></ruby>",
  );
}

/**
 * Parse text with `漢字[かんじ]` notation into character-aligned metadata,
 * then segment into clickable word tokens using the dictionary (longest match)
 * or kanji/kana heuristics before the dictionary finishes loading.
 */
function tokenizeFuriganaText(rawText, dict) {
  // 1. Parse `漢字[かんじ]` into units: { base, rubyHtml }
  const units = [];
  const regex = /([\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF々]+)\[([^\]]+?)\]/g;
  let lastIndex = 0;
  let m;
  while ((m = regex.exec(rawText)) !== null) {
    if (m.index > lastIndex) {
      for (const ch of rawText.slice(lastIndex, m.index)) {
        units.push({ base: ch, html: escapeHtml(ch) });
      }
    }
    units.push({
      base: m[1],
      html: `<ruby>${escapeHtml(m[1])}<rt>${escapeHtml(m[2])}</rt></ruby>`,
      hasRuby: true,
    });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < rawText.length) {
    for (const ch of rawText.slice(lastIndex)) {
      units.push({ base: ch, html: escapeHtml(ch) });
    }
  }

  // Build plain string and map from plain char offset -> unit index
  let plain = "";
  const charToUnit = [];
  for (let ui = 0; ui < units.length; ui++) {
    const b = units[ui].base;
    for (let ci = 0; ci < b.length; ci++) {
      charToUnit.push(ui);
    }
    plain += b;
  }

  const tokens = [];
  let i = 0;
  while (i < plain.length) {
    const ch = plain[i];
    if (!JP_CHAR_RE.test(ch)) {
      // Non-Japanese punctuation / whitespace
      let end = i + 1;
      while (end < plain.length && !JP_CHAR_RE.test(plain[end])) end++;
      const sliceUnits = collectUnitsHtml(units, charToUnit, i, end);
      tokens.push({ surface: plain.slice(i, end), html: sliceUnits, clickable: false });
      i = end;
      continue;
    }

    // Try dictionary longest-match (up to 8 chars, respecting unit boundaries)
    let matchedEnd = -1;
    if (dict) {
      const maxLen = Math.min(8, plain.length - i);
      for (let len = maxLen; len >= 1; len--) {
        const end = i + len;
        // Do not split inside a kanji[furigana] unit
        if (end < plain.length && charToUnit[end] === charToUnit[end - 1]) continue;
        const sub = plain.slice(i, end);
        if (len === 1 && PARTICLES.has(sub)) continue;
        if (dict.terms?.[sub] || dict.readings?.[sub]) {
          matchedEnd = end;
          break;
        }
        if (len >= 2) {
          const deinf = generateDeinflections(sub);
          if (deinf.some((c) => dict.terms?.[c] || dict.readings?.[c])) {
            matchedEnd = end;
            break;
          }
        }
      }
    }

    if (matchedEnd > i) {
      tokens.push({
        surface: plain.slice(i, matchedEnd),
        html: collectUnitsHtml(units, charToUnit, i, matchedEnd),
        clickable: true,
      });
      i = matchedEnd;
      continue;
    }

    // Heuristic fallback: group kanji + trailing hiragana, or katakana run, or 1 char
    if (units[charToUnit[i]]?.hasRuby || KANJI_RE.test(ch)) {
      let end = i + 1;
      while (end < plain.length && charToUnit[end] === charToUnit[i]) end++;
      while (end < plain.length && /[\u3040-\u309F]/.test(plain[end]) && !PARTICLES.has(plain[end]) && end - i < 5) {
        end++;
      }
      tokens.push({
        surface: plain.slice(i, end),
        html: collectUnitsHtml(units, charToUnit, i, end),
        clickable: true,
      });
      i = end;
    } else if (/[\u30A0-\u30FFー]/.test(ch)) {
      let end = i + 1;
      while (end < plain.length && /[\u30A0-\u30FFー]/.test(plain[end])) end++;
      tokens.push({
        surface: plain.slice(i, end),
        html: collectUnitsHtml(units, charToUnit, i, end),
        clickable: true,
      });
      i = end;
    } else {
      const end = i + 1;
      tokens.push({
        surface: plain.slice(i, end),
        html: collectUnitsHtml(units, charToUnit, i, end),
        clickable: !PARTICLES.has(ch),
      });
      i = end;
    }
  }
  return tokens;
}

function collectUnitsHtml(units, charToUnit, startChar, endChar) {
  let htmlStr = "";
  let lastUnit = -1;
  for (let c = startChar; c < endChar; c++) {
    const ui = charToUnit[c];
    if (ui !== lastUnit) {
      htmlStr += units[ui].html;
      lastUnit = ui;
    }
  }
  return htmlStr;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 3. GRAMMAR CARD PARSING, SEEDING & SESSION STATE
 * ═══════════════════════════════════════════════════════════════════════════ */

function hashCode(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

function seededRandom(seed) {
  const x = Math.sin(seed + 1) * 10000;
  return x - Math.floor(x);
}

function parseDrillExamples(rawHtml) {
  const rawText = stripHtmlAndDecode(rawHtml);
  return rawText
    .split("===")
    .map((e) => e.trim())
    .filter(Boolean)
    .map((entry) => {
      const segs = entry.split("|").map((s) => s.trim());
      if (segs.length < 3) return null;
      const parts = segs[1]
        .split(";")
        .map((p) => p.trim())
        .filter(Boolean);
      return {
        frame: segs[0],
        parts,
        answer: segs[2],
      };
    })
    .filter(Boolean);
}

function parseMcqItems(rawHtml) {
  const rawText = stripHtmlAndDecode(rawHtml);
  return rawText
    .split("===")
    .map((e) => e.trim())
    .filter(Boolean)
    .map((entry) => {
      const segs = entry.split("|").map((s) => s.trim());
      if (segs.length < 3) return null;
      const choicesRaw = segs[2]
        .split(";")
        .map((c) => c.trim())
        .filter(Boolean);
      let correctIdx = -1;
      const choices = choicesRaw.map((c, idx) => {
        if (c.startsWith("*")) {
          correctIdx = idx;
          return c.slice(1).trim();
        }
        return c;
      });
      return {
        context: segs[0],
        sentence: segs[1],
        choices,
        correctIdx,
      };
    })
    .filter(Boolean);
}

function shuffleWithIndices(arr, seed) {
  const items = arr.slice();
  const indices = arr.map((_, i) => i);
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(seededRandom(seed + i + 100) * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  return { items, indices };
}

function getGrammarStorageKey(ankiFields) {
  const id = (ankiFields.GrammarPoint || ankiFields.CardID || "grammar").trim();
  return `kiku-grammar-state-${id}`;
}

function loadGrammarSession(ankiFields, totalExamples) {
  const dayNum = Math.floor(Date.now() / 86400000);
  const cardHash = hashCode((ankiFields.GrammarPoint || "").trim());
  const defaultIdx = totalExamples > 0 ? Math.floor(seededRandom(dayNum + cardHash) * totalExamples) : 0;
  try {
    const raw = sessionStorage.getItem(getGrammarStorageKey(ankiFields));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed.exampleIdx === "number" && parsed.exampleIdx >= 0 && parsed.exampleIdx < totalExamples) {
        return {
          exampleIdx: parsed.exampleIdx,
          placedIndices: Array.isArray(parsed.placedIndices) ? parsed.placedIndices : [],
          mcqChoice: typeof parsed.mcqChoice === "number" ? parsed.mcqChoice : -1,
          dayNum,
          cardHash,
        };
      }
    }
  } catch {}
  return {
    exampleIdx: defaultIdx,
    placedIndices: [],
    mcqChoice: -1,
    dayNum,
    cardHash,
  };
}

function saveGrammarSession(ankiFields, state) {
  try {
    sessionStorage.setItem(getGrammarStorageKey(ankiFields), JSON.stringify(state));
  } catch {}
}

function loadHideFurigana() {
  try {
    return sessionStorage.getItem("kiku-grammar-hide-rt") === "1";
  } catch {
    return false;
  }
}

function saveHideFurigana(val) {
  try {
    sessionStorage.setItem("kiku-grammar-hide-rt", val ? "1" : "0");
  } catch {}
}

function extractBunproUrl(notesHtml) {
  if (!notesHtml) return null;
  const m = notesHtml.match(/href=["'](https?:\/\/bunpro\.jp\/[^"']+)["']/i);
  return m ? m[1] : null;
}

function stripBunproLink(notesHtml) {
  return String(notesHtml || "").replace(/<a[^>]*bunpro\.jp[^>]*>.*?<\/a>/gi, "").trim();
}

function formatMainDefinitionHtml(ankiFields) {
  const parts = [];
  if (ankiFields.Formation) {
    parts.push(
      `<div><div class="kiku-grammar-section-title">Formation</div><div class="kiku-grammar-formation">${renderFuriganaHtml(ankiFields.Formation)}</div></div>`,
    );
  }
  const cleanNotes = stripBunproLink(ankiFields.Notes);
  if (cleanNotes) {
    parts.push(
      `<div><div class="kiku-grammar-section-title">Notes</div><div class="kiku-grammar-notes">${renderFuriganaHtml(cleanNotes)}</div></div>`,
    );
  }
  if (parts.length === 0) return "";
  return `<div class="kiku-grammar-def">${parts.join("")}</div>`;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 4. GLOBAL WORD LOOKUP STATE (SHARED BETWEEN Sentence AND CardEnd)
 * ═══════════════════════════════════════════════════════════════════════════ */

function getLookupBus() {
  globalThis.KIKU ??= {};
  if (!globalThis.KIKU.lookupListeners) {
    globalThis.KIKU.lookupListeners = new Set();
  }
  return globalThis.KIKU;
}

function triggerWordLookup(surface) {
  const bus = getLookupBus();
  bus.lastLookupWord = surface;
  for (const fn of bus.lookupListeners) {
    try {
      fn(surface);
    } catch {}
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 5. GRAMMAR UI COMPONENTS (Sentence, ExternalLinks, LookupSheet)
 * ═══════════════════════════════════════════════════════════════════════════ */

function renderTokenSpans(htmlFn, tokens, onWordTap, extraPropsFn) {
  return tokens.map((tok) => {
    if (!tok.clickable) {
      return htmlFn`<span innerHTML=${tok.html}></span>`;
    }
    const extra = extraPropsFn ? extraPropsFn(tok) : {};
    return htmlFn`<span
      class="kiku-word-token tappable"
      innerHTML=${tok.html}
      on:click=${(e) => {
        if (extra.shouldIntercept && !extra.shouldIntercept(e)) return;
        e.stopPropagation();
        onWordTap(tok.surface);
      }}
      on:touchend=${(e) => e.stopPropagation()}
      on:contextmenu=${(e) => {
        e.preventDefault();
        e.stopPropagation();
        onWordTap(tok.surface);
      }}
    ></span>`;
  });
}

function GrammarSentenceComponent({ ctx }) {
  const {
    html,
    Show,
    For,
    createSignal,
    createMemo,
    createResource,
    onMount,
    onCleanup,
    $ankiFields,
    useCardContext,
    useGeneralContext,
  } = ctx;
  const { $card } = useCardContext();
  const { assetsPath } = useGeneralContext();

  const isMcq = () => $ankiFields.GrammarMode === "mcq";
  const isBack = () => $card.side === "back";

  const $entries = createMemo(() =>
    isMcq() ? parseMcqItems($ankiFields.Items) : parseDrillExamples($ankiFields.Examples),
  );

  const initialSession = loadGrammarSession($ankiFields, $entries().length);
  const [$exampleIdx, $setExampleIdx] = createSignal(initialSession.exampleIdx);
  const [$placedIndices, $setPlacedIndices] = createSignal(initialSession.placedIndices);
  const [$mcqChoice, $setMcqChoice] = createSignal(initialSession.mcqChoice);
  const [$hideFurigana, $setHideFurigana] = createSignal(loadHideFurigana());
  const [$lookupMode, $setLookupMode] = createSignal(false);

  const [$$dict] = createResource(() => loadGrammarDict(assetsPath));

  const persistSession = (overrides = {}) => {
    saveGrammarSession($ankiFields, {
      exampleIdx: overrides.exampleIdx ?? $exampleIdx(),
      placedIndices: overrides.placedIndices ?? $placedIndices(),
      mcqChoice: overrides.mcqChoice ?? $mcqChoice(),
    });
  };

  const $currentEntry = createMemo(() => {
    const list = $entries();
    if (list.length === 0) return null;
    const idx = Math.max(0, Math.min($exampleIdx(), list.length - 1));
    return list[idx];
  });

  const $seed = createMemo(() => initialSession.dayNum + initialSession.cardHash + $exampleIdx() * 31);

  const $shuffledDrill = createMemo(() => {
    const entry = $currentEntry();
    if (!entry || isMcq()) return { items: [], indices: [] };
    return shuffleWithIndices(entry.parts, $seed());
  });

  const $shuffledMcq = createMemo(() => {
    const entry = $currentEntry();
    if (!entry || !isMcq()) return { items: [], indices: [] };
    return shuffleWithIndices(entry.choices, $seed());
  });

  const changeExample = (delta) => {
    const len = $entries().length;
    if (len <= 1) return;
    const nextIdx = ($exampleIdx() + delta + len) % len;
    $setExampleIdx(nextIdx);
    $setPlacedIndices([]);
    $setMcqChoice(-1);
    persistSession({ exampleIdx: nextIdx, placedIndices: [], mcqChoice: -1 });
  };

  const toggleFurigana = () => {
    const next = !$hideFurigana();
    $setHideFurigana(next);
    saveHideFurigana(next);
  };

  // Drill interaction handlers
  const placeTile = (shuffledIdx) => {
    const entry = $currentEntry();
    if (!entry || isMcq() || isBack()) return;
    const current = $placedIndices();
    if (current.includes(shuffledIdx)) return;
    if (current.length >= entry.parts.length) return;
    const next = [...current, shuffledIdx];
    $setPlacedIndices(next);
    persistSession({ placedIndices: next });
  };

  const removeSlot = (slotPos) => {
    if (isBack()) return;
    const current = $placedIndices();
    if (slotPos >= current.length) return;
    const next = current.slice();
    next.splice(slotPos, 1);
    $setPlacedIndices(next);
    persistSession({ placedIndices: next });
  };

  const resetDrill = () => {
    if (isBack()) return;
    $setPlacedIndices([]);
    $setMcqChoice(-1);
    persistSession({ placedIndices: [], mcqChoice: -1 });
  };

  const pickMcq = (shuffledIdx) => {
    if (!isMcq() || isBack()) return;
    $setMcqChoice(shuffledIdx);
    persistSession({ mcqChoice: shuffledIdx });
  };

  const $drillResult = createMemo(() => {
    const entry = $currentEntry();
    if (!entry || isMcq()) return null;
    const placed = $placedIndices();
    if (placed.length !== entry.parts.length) return null;
    const sh = $shuffledDrill();
    const isCorrect = placed.every((shIdx, pos) => sh.items[shIdx] === entry.parts[pos]);
    return isCorrect ? "correct" : "wrong";
  });

  const $mcqResult = createMemo(() => {
    const entry = $currentEntry();
    const choice = $mcqChoice();
    if (!entry || !isMcq() || choice < 0) return null;
    const sh = $shuffledMcq();
    return sh.indices[choice] === entry.correctIdx ? "correct" : "wrong";
  });

  // Keyboard shortcuts
  onMount(() => {
    const onKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditableTarget(e)) return;
      if (e.key === "[") {
        e.preventDefault();
        changeExample(-1);
      } else if (e.key === "]") {
        e.preventDefault();
        changeExample(1);
      } else if (e.code === "KeyF") {
        e.preventDefault();
        toggleFurigana();
      } else if (e.code === "KeyL" && !isBack()) {
        e.preventDefault();
        $setLookupMode((v) => !v);
      } else if ((e.code === "Backspace" || e.code === "KeyR") && !isBack()) {
        e.preventDefault();
        resetDrill();
      } else if (!isBack() && /^[1-5]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (isMcq()) {
          if (idx < $shuffledMcq().items.length) pickMcq(idx);
        } else {
          if (idx < $shuffledDrill().items.length) placeTile(idx);
        }
      } else if (!isBack() && isMcq() && /^[a-dA-D]$/.test(e.key)) {
        const idx = e.key.toUpperCase().charCodeAt(0) - 65;
        if (idx < $shuffledMcq().items.length) pickMcq(idx);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => document.removeEventListener("keydown", onKeyDown, true));
  });

  // Long-press helper for mobile tile/choice lookup
  const makeTilePressHandlers = (onNormalClick) => {
    let timer = 0;
    let longPressed = false;
    return {
      onTouchStart: (e) => {
        longPressed = false;
        const target = e.composedPath?.()[0] ?? e.target;
        const tok = target instanceof HTMLElement ? target.closest(".kiku-word-token") : null;
        if (tok && tok.textContent) {
          const surface = tok.dataset.surface || tok.textContent.trim();
          timer = setTimeout(() => {
            longPressed = true;
            triggerWordLookup(surface);
          }, 380);
        }
      },
      onTouchEnd: (e) => {
        e.stopPropagation();
        if (timer) {
          clearTimeout(timer);
          timer = 0;
        }
        if (longPressed) {
          e.preventDefault();
          longPressed = false;
        }
      },
      onClick: (e) => {
        e.stopPropagation();
        if (longPressed) {
          longPressed = false;
          return;
        }
        if ($lookupMode()) {
          const target = e.composedPath?.()[0] ?? e.target;
          const tok = target instanceof HTMLElement ? target.closest(".kiku-word-token") : null;
          if (tok) {
            triggerWordLookup(tok.dataset.surface || tok.textContent.trim());
          }
          return;
        }
        onNormalClick();
      },
    };
  };

  // Render tokenized text with clickable words
  const renderTokens = (rawText, allowSingleTapLookup = true) => {
    const dict = $$dict.state === "ready" ? $$dict() : null;
    const tokens = tokenizeFuriganaText(rawText, dict);
    return tokens.map((tok) => {
      if (!tok.clickable) {
        return html`<span innerHTML=${tok.html}></span>`;
      }
      return html`<span
        class="kiku-word-token tappable"
        data-surface=${tok.surface}
        innerHTML=${tok.html}
        on:click=${(e) => {
          if (!allowSingleTapLookup) return;
          e.stopPropagation();
          triggerWordLookup(tok.surface);
        }}
        on:touchend=${(e) => {
          if (allowSingleTapLookup) e.stopPropagation();
        }}
        on:contextmenu=${(e) => {
          e.preventDefault();
          e.stopPropagation();
          triggerWordLookup(tok.surface);
        }}
      ></span>`;
    });
  };

  // Render Drill Frame with interactive blank slots
  const renderDrillFrame = () => {
    const entry = $currentEntry();
    if (!entry) return null;
    const segments = entry.frame.split("＿");
    const sh = $shuffledDrill();
    const placed = $placedIndices();
    const result = $drillResult();

    const nodes = [];
    for (let i = 0; i < segments.length; i++) {
      if (segments[i]) {
        nodes.push(...renderTokens(segments[i], true));
      }
      if (i < segments.length - 1) {
        const slotIdx = i;
        const filledShIdx = placed[slotIdx];
        const isFilled = filledShIdx !== undefined;
        const slotText = isFilled ? sh.items[filledShIdx] : "";
        const slotClass = [
          "kiku-blank-slot tappable",
          isFilled ? "is-filled" : "",
          result === "correct" ? "is-correct" : result === "wrong" ? "is-wrong" : "",
        ]
          .filter(Boolean)
          .join(" ");

        nodes.push(
          html`<span
            class=${slotClass}
            title=${isFilled ? "Click to remove" : `Blank ${slotIdx + 1}`}
            on:click=${(e) => {
              e.stopPropagation();
              if (isFilled) removeSlot(slotIdx);
            }}
            on:touchend=${(e) => e.stopPropagation()}
            innerHTML=${isFilled ? renderFuriganaHtml(slotText) : "&nbsp;"}
          ></span>`,
        );
      }
    }
    return nodes;
  };

  // Render MCQ Front Frame with single blank
  const renderMcqFrontFrame = () => {
    const entry = $currentEntry();
    if (!entry) return null;
    const segments = entry.sentence.split("＿");
    const sh = $shuffledMcq();
    const picked = $mcqChoice();
    const result = $mcqResult();
    const pickedText = picked >= 0 ? sh.items[picked] : "";

    const nodes = [];
    for (let i = 0; i < segments.length; i++) {
      if (segments[i]) {
        nodes.push(...renderTokens(segments[i], true));
      }
      if (i < segments.length - 1) {
        const slotClass = [
          "kiku-blank-slot tappable",
          picked >= 0 ? "is-filled" : "",
          result === "correct" ? "is-correct" : result === "wrong" ? "is-wrong" : "",
        ]
          .filter(Boolean)
          .join(" ");
        nodes.push(
          html`<span
            class=${slotClass}
            on:click=${(e) => {
              e.stopPropagation();
              if (picked >= 0) resetDrill();
            }}
            on:touchend=${(e) => e.stopPropagation()}
            innerHTML=${picked >= 0 ? renderFuriganaHtml(pickedText) : "&nbsp;"}
          ></span>`,
        );
      }
    }
    return nodes;
  };

  // Render Back-Side Highlighted Answer
  const renderBackAnswer = () => {
    const entry = $currentEntry();
    if (!entry) return null;

    if (!isMcq()) {
      const segments = entry.frame.split("＿");
      const nodes = [];
      for (let i = 0; i < segments.length; i++) {
        if (segments[i]) nodes.push(...renderTokens(segments[i], true));
        if (i < segments.length - 1 && i < entry.parts.length) {
          const color = PART_COLORS[i % PART_COLORS.length];
          nodes.push(
            html`<span class="kiku-part-highlight" style=${`--part-color:${color}`}>
              ${renderTokens(entry.parts[i], true)}
            </span>`,
          );
        }
      }
      return nodes;
    } else {
      const segments = entry.sentence.split("＿");
      const correctText = entry.choices[entry.correctIdx] || "";
      const nodes = [];
      for (let i = 0; i < segments.length; i++) {
        if (segments[i]) nodes.push(...renderTokens(segments[i], true));
        if (i < segments.length - 1) {
          nodes.push(
            html`<span class="kiku-part-highlight" style="--part-color: var(--color-success)">
              ${renderTokens(correctText, true)}
            </span>`,
          );
        }
      }
      return nodes;
    }
  };

  const letters = ["A", "B", "C", "D", "E", "F"];

  return html`<div
    class=${() =>
      [
        "kiku-grammar-root animate-fade-in",
        $hideFurigana() ? "kiku-grammar-hide-rt" : "",
        $lookupMode() ? "kiku-lookup-active" : "",
      ]
        .filter(Boolean)
        .join(" ")}
  >
    <!-- Toolbar -->
    <div class="kiku-grammar-toolbar">
      <div class="kiku-grammar-toolbar-group">
        <${Show} when=${() => Boolean($ankiFields.Level)}>
          <span class="kiku-grammar-level">${$ankiFields.Level}</span>
        <//>
        <${Show} when=${() => $entries().length > 1}>
          <button
            type="button"
            class="kiku-grammar-btn tappable"
            title="Previous example ([)"
            on:click=${(e) => {
              e.stopPropagation();
              changeExample(-1);
            }}
            on:touchend=${(e) => e.stopPropagation()}
          >
            ◀
          </button>
          <span class="text-xs font-medium opacity-75">
            ${() => `${$exampleIdx() + 1} / ${$entries().length}`}
          </span>
          <button
            type="button"
            class="kiku-grammar-btn tappable"
            title="Next example (])"
            on:click=${(e) => {
              e.stopPropagation();
              changeExample(1);
            }}
            on:touchend=${(e) => e.stopPropagation()}
          >
            ▶
          </button>
        <//>
      </div>

      <div class="kiku-grammar-toolbar-group">
        <button
          type="button"
          class=${() => `kiku-grammar-btn tappable ${!$hideFurigana() ? "is-active" : ""}`}
          title="Toggle Furigana (F)"
          on:click=${(e) => {
            e.stopPropagation();
            toggleFurigana();
          }}
          on:touchend=${(e) => e.stopPropagation()}
        >
          振仮名
        </button>
        <${Show} when=${() => !isBack()}>
          <button
            type="button"
            class=${() => `kiku-grammar-btn tappable ${$lookupMode() ? "is-active" : ""}`}
            title="Toggle Word Lookup mode on tiles (L)"
            on:click=${(e) => {
              e.stopPropagation();
              $setLookupMode((v) => !v);
            }}
            on:touchend=${(e) => e.stopPropagation()}
          >
            🔍 Lookup
          </button>
        <//>
      </div>
    </div>

    <!-- Front Side -->
    <${Show} when=${() => !isBack() && $currentEntry()}>
      <div class="kiku-grammar-instruction">
        ${() =>
          isMcq()
            ? "最もよいものを選びなさい (Tap words to look up • Long-press choice for lookup)"
            : "並べ替えなさい (Tap tiles or 1–5 • Tap words to look up)"}
      </div>

      <${Show} when=${() => isMcq() && $currentEntry()?.context}>
        <div class="kiku-grammar-context">
          （<span innerHTML=${() => renderFuriganaHtml($currentEntry().context)}></span>）
        </div>
      <//>

      <div class=${() => {
        const res = isMcq() ? $mcqResult() : $drillResult();
        return `kiku-grammar-sentence-box ${res === "correct" ? "is-correct" : res === "wrong" ? "is-wrong" : ""}`;
      }}>
        ${() => (isMcq() ? renderMcqFrontFrame() : renderDrillFrame())}
      </div>

      <!-- Feedback Pill -->
      <${Show} when=${() => (isMcq() ? $mcqResult() : $drillResult())}>
        <div class=${() => `kiku-feedback-pill is-${isMcq() ? $mcqResult() : $drillResult()}`}>
          ${() =>
            (isMcq() ? $mcqResult() : $drillResult()) === "correct"
              ? "✓ 正解！"
              : "✗ もう一度試してみよう"}
        </div>
      <//>

      <!-- Drill Tiles -->
      <${Show} when=${() => !isMcq()}>
        <div class="kiku-options-grid">
          <${For} each=${() => $shuffledDrill().items}>
            ${(part, idx) => {
              const handlers = makeTilePressHandlers(() => placeTile(idx()));
              const isUsed = () => $placedIndices().includes(idx());
              return html`<div
                class=${() => `kiku-option-tile tappable ${isUsed() ? "is-used" : ""}`}
                on:touchstart=${handlers.onTouchStart}
                on:touchend=${handlers.onTouchEnd}
                on:click=${handlers.onClick}
              >
                <span class="kiku-tile-key">${() => idx() + 1}</span>
                <span>${() => renderTokens(part, false)}</span>
              </div>`;
            }}
          <//>
        </div>
        <${Show} when=${() => $placedIndices().length > 0}>
          <div class="flex justify-center">
            <button
              type="button"
              class="kiku-grammar-btn tappable"
              title="Reset tiles (R / Backspace)"
              on:click=${(e) => {
                e.stopPropagation();
                resetDrill();
              }}
              on:touchend=${(e) => e.stopPropagation()}
            >
              ↺ Reset
            </button>
          </div>
        <//>
      <//>

      <!-- MCQ Choices -->
      <${Show} when=${() => isMcq()}>
        <div class="kiku-mcq-list">
          <${For} each=${() => $shuffledMcq().items}>
            ${(choice, idx) => {
              const handlers = makeTilePressHandlers(() => pickMcq(idx()));
              const isPicked = () => $mcqChoice() === idx();
              const isCorrectChoice = () => $shuffledMcq().indices[idx()] === $currentEntry().correctIdx;
              const cls = () => {
                const picked = $mcqChoice();
                if (picked < 0) return "kiku-mcq-choice tappable";
                if (isCorrectChoice()) return "kiku-mcq-choice tappable is-correct";
                if (isPicked()) return "kiku-mcq-choice tappable is-wrong";
                return "kiku-mcq-choice tappable is-dimmed";
              };
              return html`<div
                class=${cls}
                on:touchstart=${handlers.onTouchStart}
                on:touchend=${handlers.onTouchEnd}
                on:click=${handlers.onClick}
              >
                <span class="kiku-mcq-letter">${() => letters[idx()]}</span>
                <span class="flex-1">${() => renderTokens(choice, false)}</span>
                <${Show} when=${() => $mcqChoice() >= 0 && (isPicked() || isCorrectChoice())}>
                  <span class="kiku-mcq-marker">
                    ${() => (isCorrectChoice() ? "✓" : "✗")}
                  </span>
                <//>
              </div>`;
            }}
          <//>
        </div>
      <//>
    <//>

    <!-- Back Side -->
    <${Show} when=${() => isBack() && $currentEntry()}>
      <${Show} when=${() => Boolean($ankiFields.Meaning)}>
        <div class="kiku-grammar-meaning-banner">${$ankiFields.Meaning}</div>
      <//>

      <${Show} when=${() => (isMcq() ? $mcqResult() : $drillResult())}>
        <div class=${() => `kiku-feedback-pill is-${isMcq() ? $mcqResult() : $drillResult()}`}>
          ${() =>
            (isMcq() ? $mcqResult() : $drillResult()) === "correct"
              ? "✓ Your attempt: Correct"
              : "✗ Your attempt: Incorrect"}
        </div>
      <//>

      <${Show} when=${() => isMcq() && $currentEntry()?.context}>
        <div class="kiku-grammar-context">
          （<span innerHTML=${() => renderFuriganaHtml($currentEntry().context)}></span>）
        </div>
      <//>

      <div class="kiku-grammar-sentence-box is-correct">
        ${renderBackAnswer}
      </div>

      <!-- Drill Parts Legend -->
      <${Show} when=${() => !isMcq()}>
        <div class="kiku-parts-legend">
          <${For} each=${() => $currentEntry()?.parts ?? []}>
            ${(part, idx) => html`<span
              class="kiku-part-pill"
              style=${() => `--part-color: ${PART_COLORS[idx() % PART_COLORS.length]}`}
            >
              ${() => renderTokens(part, true)}
            </span>`}
          <//>
        </div>
      <//>

      <!-- MCQ Choices Review -->
      <${Show} when=${() => isMcq()}>
        <div class="kiku-mcq-list">
          <${For} each=${() => $shuffledMcq().items}>
            ${(choice, idx) => {
              const isCorrectChoice = () => $shuffledMcq().indices[idx()] === $currentEntry().correctIdx;
              const isPicked = () => $mcqChoice() === idx();
              const cls = () =>
                isCorrectChoice()
                  ? "kiku-mcq-choice is-correct"
                  : isPicked()
                    ? "kiku-mcq-choice is-wrong"
                    : "kiku-mcq-choice is-dimmed";
              return html`<div class=${cls}>
                <span class="kiku-mcq-letter">${() => letters[idx()]}</span>
                <span class="flex-1">${() => renderTokens(choice, true)}</span>
                <span class="kiku-mcq-marker">${() => (isCorrectChoice() ? "✓" : "✗")}</span>
              </div>`;
            }}
          <//>
        </div>
      <//>
    <//>
  </div>`;
}

function WordLookupDrawer({ ctx }) {
  const {
    html,
    Show,
    For,
    Portal,
    createSignal,
    createResource,
    onMount,
    onCleanup,
    $ankiFields,
    useCardContext,
    useGeneralContext,
  } = ctx;
  const { $card, $setCard } = useCardContext();
  const { $general, assetsPath, workerApi } = useGeneralContext();

  const [$activeWord, $setActiveWord] = createSignal(null);
  const [$expandedNoteId, $setExpandedNoteId] = createSignal(null);

  onMount(() => {
    const bus = getLookupBus();
    const handler = (word) => {
      $setExpandedNoteId(null);
      $setActiveWord(word);
    };
    bus.lookupListeners.add(handler);

    const onKey = (e) => {
      if (e.key === "Escape" && $activeWord()) {
        e.preventDefault();
        $setActiveWord(null);
      }
    };
    document.addEventListener("keydown", onKey, true);

    onCleanup(() => {
      bus.lookupListeners.delete(handler);
      document.removeEventListener("keydown", onKey, true);
    });
  });

  const [$$lookupData] = createResource($activeWord, async (surface) => {
    if (!surface) return null;
    const dict = await loadGrammarDict(assetsPath).catch(() => null);
    const dictMatches = lookupWordInDict(dict, surface);
    const candidates = generateDeinflections(surface);
    const kanjiChars = Array.from(new Set((surface.match(/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g) || [])));

    let kikuNotes = [];
    let kanjiInfos = [];
    try {
      const w = await workerApi.promise;
      const exprList = Array.from(
        new Set([...candidates, ...dictMatches.map((m) => m.expression)]),
      );
      const [sharedRes, ...kInfos] = await Promise.all([
        w.queryShared({
          kanjiList: [],
          readingList: [],
          expressionList: exprList,
          ankiFields: { Expression: "", CardID: $ankiFields.CardID || "0" },
          withNewNotes: false,
        }),
        ...kanjiChars.map((k) => w.lookupKanji(k).then((info) => (info ? { kanji: k, ...info } : null))),
      ]);
      const noteMap = new Map();
      for (const expr of exprList) {
        for (const n of sharedRes?.expressionResult?.[expr] || []) {
          noteMap.set(n.noteId, n);
        }
      }
      kikuNotes = Array.from(noteMap.values()).slice(0, 5);
      kanjiInfos = kInfos.filter(Boolean);
    } catch {}

    return { surface, dictMatches, kikuNotes, kanjiInfos };
  });

  const openKikuNoteNested = (note) => {
    const mapped = {
      ...Object.fromEntries(Object.entries(note.fields || {}).map(([k, v]) => [k, v?.value ?? ""])),
      CardID: note.cards?.[0]?.toString() ?? "",
      Tags: (note.tags || []).join(" "),
    };
    $setActiveWord(null);
    $setCard("nestedAnkiFields", mapped);
    $setCard("nestedNoteId", note.noteId);
    $setCard("navigateBack", (old) => [...old, () => $setCard("page", "main")]);
    $setCard("page", "nested");
  };

  const toggleExpandNote = (noteId) => {
    $setExpandedNoteId((prev) => (prev === noteId ? null : noteId));
  };

  return html`<${Show} when=${() => Boolean($activeWord()) && Boolean($general.layoutRef)}>
    <${Portal} mount=${() => $general.layoutRef}>
      <div
        class="kiku-lookup-backdrop tappable"
        on:click=${(e) => {
          e.stopPropagation();
          $setActiveWord(null);
        }}
        on:touchend=${(e) => e.stopPropagation()}
      >
        <div
          class="kiku-lookup-sheet"
          on:click=${(e) => e.stopPropagation()}
          on:touchend=${(e) => e.stopPropagation()}
        >
          <div class="kiku-lookup-header">
            <div>
              <div class="kiku-lookup-word">${$activeWord}</div>
              <${Show} when=${() => {
                const r = $$lookupData()?.dictMatches?.[0]?.reading;
                return Boolean(r && r !== $activeWord());
              }}>
                <div class="kiku-lookup-reading">
                  ${() => $$lookupData().dictMatches[0].reading}
                </div>
              <//>
            </div>
            <div class="kiku-lookup-kiku-actions">
              <a
                class="kiku-grammar-btn"
                target="_blank"
                rel="noopener"
                href=${() => `https://jisho.org/search/${encodeURIComponent($activeWord() || "")}`}
              >
                Jisho
              </a>
              <a
                class="kiku-grammar-btn"
                target="_blank"
                rel="noopener"
                href=${() => `https://jpdb.io/search?q=${encodeURIComponent($activeWord() || "")}`}
              >
                JPDB
              </a>
              <button
                type="button"
                class="kiku-grammar-btn"
                on:click=${() => $setActiveWord(null)}
              >
                ✕
              </button>
            </div>
          </div>

          <${Show}
            when=${() => $$lookupData.state === "ready"}
            fallback=${html`<div class="text-sm opacity-60">Looking up...</div>`}
          >
            <!-- JMdict Results -->
            <${Show}
              when=${() => ($$lookupData()?.dictMatches?.length ?? 0) > 0}
              fallback=${html`<div class="text-sm opacity-70">No offline JMdict match found for “${$activeWord}”.</div>`}
            >
              <div class="flex flex-col gap-2">
                <${For} each=${() => $$lookupData().dictMatches}>
                  ${(m) => html`<div class="kiku-lookup-entry">
                    <div class="flex items-baseline gap-2 flex-wrap">
                      <span class="font-bold text-base">${m.expression}</span>
                      <${Show} when=${Boolean(m.reading && m.reading !== m.expression)}>
                        <span class="text-sm opacity-75">【${m.reading}】</span>
                      <//>
                      <${Show} when=${Boolean(m.pos)}>
                        <span class="kiku-lookup-pos">${m.pos}</span>
                      <//>
                    </div>
                    <div class="text-sm leading-snug">
                      ${m.glosses.join(" · ")}
                    </div>
                  </div>`}
                <//>
              </div>
            <//>

            <!-- Kiku Collection Matches -->
            <${Show} when=${() => ($$lookupData()?.kikuNotes?.length ?? 0) > 0}>
              <div class="flex flex-col gap-1.5">
                <div class="kiku-grammar-section-title">In Your Anki Collection</div>
                <${For} each=${() => $$lookupData().kikuNotes}>
                  ${(note) => {
                    const expr = note.fields?.Expression?.value || "";
                    const read = note.fields?.ExpressionReading?.value || "";
                    const defRaw = note.fields?.MainDefinition?.value || "";
                    const defPlain = htmlToCleanText(defRaw);
                    const sentenceHtml =
                      note.fields?.SentenceFurigana?.value ||
                      note.fields?.Sentence?.value ||
                      "";
                    const sentenceTrans = note.fields?.SentenceTranslation?.value || "";
                    const isExpanded = () => $expandedNoteId() === note.noteId;
                    return html`<div class="kiku-lookup-kiku-card">
                      <div class="kiku-lookup-kiku-row">
                        <div class="kiku-lookup-kiku-info">
                          <div class="kiku-lookup-kiku-title">
                            ${expr}
                            <${Show} when=${Boolean(read && read !== expr)}>
                              <span class="opacity-70 font-normal ml-1">(${read})</span>
                            <//>
                          </div>
                          <div class="kiku-lookup-kiku-def">${defPlain}</div>
                        </div>
                        <div class="kiku-lookup-kiku-actions">
                          <button
                            type="button"
                            class="kiku-grammar-btn is-active"
                            on:click=${() => toggleExpandNote(note.noteId)}
                          >
                            ${() => (isExpanded() ? "Hide ▲" : "View Card ▼")}
                          </button>
                          <${Show} when=${() => $card.side === "back"}>
                            <button
                              type="button"
                              class="kiku-grammar-btn"
                              title="Open full Kiku card"
                              on:click=${() => openKikuNoteNested(note)}
                            >
                              Full ↗
                            </button>
                          <//>
                        </div>
                      </div>
                      <${Show} when=${isExpanded}>
                        <div class="kiku-lookup-kiku-expanded">
                          <${Show} when=${Boolean(sentenceHtml)}>
                            <div
                              class="kiku-lookup-kiku-sentence"
                              innerHTML=${renderFuriganaHtml(sentenceHtml)}
                            ></div>
                          <//>
                          <${Show} when=${Boolean(sentenceTrans)}>
                            <div
                              class="kiku-lookup-kiku-translation"
                              innerHTML=${sentenceTrans}
                            ></div>
                          <//>
                          <${Show} when=${Boolean(defRaw)}>
                            <div
                              class="kiku-lookup-kiku-full-def"
                              innerHTML=${defRaw}
                            ></div>
                          <//>
                        </div>
                      <//>
                    </div>`;
                  }}
                <//>
              </div>
            <//>

            <!-- Kanji Breakdown -->
            <${Show} when=${() => ($$lookupData()?.kanjiInfos?.length ?? 0) > 0}>
              <div class="flex flex-col gap-1.5">
                <div class="kiku-grammar-section-title">Kanji</div>
                <div class="kiku-lookup-kanji-grid">
                  <${For} each=${() => $$lookupData().kanjiInfos}>
                    ${(k) => html`<div class="kiku-lookup-kanji-pill">
                      <span class="font-bold text-base">${k.kanji}</span>
                      <span class="opacity-80">${k.wkMeaning || k.keyword || (k.meanings && k.meanings[0]) || ""}</span>
                    </div>`}
                  <//>
                </div>
              </div>
            <//>
          <//>
        </div>
      </div>
    <//>
  <//>`;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 6. KIKU PLUGIN EXPORT
 * ═══════════════════════════════════════════════════════════════════════════ */

/** @type { KikuPlugin } */
export const plugin = {
  onPluginLoad: ({ ctx }) => {
    const { $ankiFields, useAnkiFieldContext, useCardContext, useGeneralContext } = ctx;
    if (!$ankiFields.GrammarMode) return;

    const { $setAnkiFields } = useAnkiFieldContext();
    const { $card } = useCardContext();
    const { assetsPath } = useGeneralContext();

    // Warm up offline dictionary in background
    loadGrammarDict(assetsPath).catch(() => {});

    // Populate Kiku's MainDefinition on the Back side with formatted Formation + Notes
    if ($card.side === "back") {
      const formattedDef = formatMainDefinitionHtml($ankiFields);
      if (formattedDef) {
        $setAnkiFields("MainDefinition", formattedDef);
      }
      if ($ankiFields.GrammarPoint) {
        $setAnkiFields("ExpressionFurigana", renderFuriganaHtml($ankiFields.GrammarPoint));
      }
    }
  },

  Sentence: ({ ctx, DefaultSentence }) => {
    const { html, $ankiFields } = ctx;
    if (!$ankiFields.GrammarMode) {
      return html`<${DefaultSentence} />`;
    }
    return html`<${GrammarSentenceComponent} ctx=${ctx} />`;
  },

  ExternalLinks: ({ ctx, DefaultExternalLinks }) => {
    const { html, Show, $ankiFields } = ctx;
    if (!$ankiFields.GrammarMode) {
      return html`<${DefaultExternalLinks} />`;
    }
    const bunproUrl = extractBunproUrl($ankiFields.Notes);
    return html`
      <${Show} when=${Boolean(bunproUrl)}>
        <a
          class="kiku-bunpro-btn"
          href=${bunproUrl}
          target="_blank"
          rel="noopener"
        >
          Bunpro ↗
        </a>
      <//>
      <${DefaultExternalLinks} />
    `;
  },

  CardEnd: ({ ctx }) => {
    const { html, Show, createSignal, createMemo, onMount, onCleanup, $ankiFields, useCardContext, useGeneralContext } = ctx;

    if ($ankiFields.GrammarMode) {
      return html`<${WordLookupDrawer} ctx=${ctx} />`;
    }

    // Existing Kiku vocab card behavior (IsClickCard "Show sentence" + inline video)
    const { $initialSide, $isInitialSide } = useCardContext();
    const { $general } = useGeneralContext();
    const [$revealed, $setRevealed] = createSignal(false);

    const getTappable = () =>
      ($general.root ?? document.querySelector("#kiku-host")?.shadowRoot)?.querySelector(
        ".expression-picture-box.tappable",
      );

    const $showButton = createMemo(
      () =>
        $initialSide() === "front" &&
        $isInitialSide() &&
        Boolean($ankiFields.IsClickCard) &&
        !$ankiFields.IsSentenceCard &&
        !$ankiFields.IsWordAndSentenceCard &&
        !$ankiFields.IsAudioCard &&
        !$revealed(),
    );

    const reveal = () => {
      const target = getTappable();
      if (target instanceof HTMLElement) target.click();
    };

    onMount(() => {
      const target = getTappable();
      const onBoxClick = () => $setRevealed((prev) => !prev);
      if (target instanceof HTMLElement) target.addEventListener("click", onBoxClick);
      const onKey = (e) => {
        if (e.code === "KeyS" && !e.ctrlKey && !e.metaKey && !e.altKey && $showButton()) reveal();
      };
      document.addEventListener("keydown", onKey, true);

      const cleanupVideo = mountInlineVideo(ctx, $general);

      onCleanup(() => {
        if (target instanceof HTMLElement) target.removeEventListener("click", onBoxClick);
        document.removeEventListener("keydown", onKey, true);
        cleanupVideo?.();
      });
    });

    return html`<${Show} when=${$showButton}>
      <div class="flex justify-center">
        <button
          type="button"
          class="btn btn-sm"
          title="Press S to show the sentence"
          on:click=${reveal}
          on:touchend=${(e) => e.stopPropagation()}
        >
          Show sentence
        </button>
      </div>
    <//>`;
  },
};
