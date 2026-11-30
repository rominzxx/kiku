/**
 * SentenceVideo: a clip of the mined line that plays like sentence audio.
 *
 * The field holds `<video src="clip.mp4"></video><audio src="clip.opus"></audio>`, so Anki's Check
 * Media keeps both files and nothing is a `[sound:]` tag Anki would autoplay on its own. A
 * per-device choice decides whether a card plays its video or its sentence audio.
 */

export type SentenceMedia = "video" | "audio";

/** `localStorage` key holding this device's {@link SentenceMedia} choice. */
export const SENTENCE_MEDIA_KEY = "kiku:sentenceMedia";

export type SentenceVideoSources = {
  /** Media file of the clip. */
  videoSrc: string;
  /** Media file of the clip's sentence audio, or `""` when the field has none. */
  audioSrc: string;
};

/** The clip and sentence audio a `SentenceVideo` field names, or `null` when it holds no video. */
export function parseSentenceVideo(html: string): SentenceVideoSources | null {
  if (!html.trim()) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const video = doc.querySelector("video");
  const videoSrc = (
    video?.getAttribute("src") ||
    video?.querySelector("source[src]")?.getAttribute("src") ||
    ""
  ).trim();
  if (!videoSrc) return null;
  const audioSrc = (doc.querySelector("audio[src]")?.getAttribute("src") || "").trim();
  return { videoSrc, audioSrc };
}

/** This device's choice, `video` unless `audio` was stored (or storage is unavailable). */
export function readSentenceMedia(storage: Pick<Storage, "getItem">): SentenceMedia {
  try {
    return storage.getItem(SENTENCE_MEDIA_KEY) === "audio" ? "audio" : "video";
  } catch {
    return "video";
  }
}

/** Stores this device's choice; a storage failure (private mode, quota) is ignored. */
export function writeSentenceMedia(storage: Pick<Storage, "setItem">, media: SentenceMedia) {
  try {
    storage.setItem(SENTENCE_MEDIA_KEY, media);
  } catch {
    // The choice then lasts only for this card.
  }
}

/** What actually plays: the chosen medium, except audio when this device cannot play the clip. */
export function effectiveSentenceMedia(
  chosen: SentenceMedia,
  videoPlayable: boolean,
): SentenceMedia {
  return chosen === "video" && videoPlayable ? "video" : "audio";
}

/**
 * The MIME type to ask `canPlayType` about for a clip. MP4 clips are H.264, which desktop Anki's
 * web view cannot decode.
 */
export function videoMimeType(src: string): string {
  const ext = src.split(".").pop()?.toLowerCase();
  if (ext === "mp4" || ext === "m4v") return 'video/mp4; codecs="avc1.640028"';
  if (ext === "webm") return "video/webm";
  return "";
}

/** `value` escaped for a double-quoted HTML attribute. */
export function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}
