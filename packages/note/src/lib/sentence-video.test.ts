import { describe, expect, it } from "vitest";
import {
  effectiveSentenceMedia,
  escapeAttr,
  parseSentenceVideo,
  readSentenceMedia,
  SENTENCE_MEDIA_KEY,
  videoMimeType,
  writeSentenceMedia,
} from "./sentence-video";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("parseSentenceVideo", () => {
  it("should read the clip and its sentence audio", () => {
    expect(
      parseSentenceVideo('<video src="ngm_1.mp4"></video><audio src="ngm_1.opus"></audio>'),
    ).toEqual({ videoSrc: "ngm_1.mp4", audioSrc: "ngm_1.opus" });
  });

  it("should read a video given through a source element", () => {
    expect(parseSentenceVideo('<video><source src="a.webm"></video>')).toEqual({
      videoSrc: "a.webm",
      audioSrc: "",
    });
  });

  it("should be null when the field has no video", () => {
    expect(parseSentenceVideo("[sound:a.mp3]")).toBeNull();
  });

  it("should be null when the field is empty", () => {
    expect(parseSentenceVideo("")).toBeNull();
  });
});

describe("sentence media preference", () => {
  it("should default to video", () => {
    expect(readSentenceMedia(memoryStorage())).toBe("video");
  });

  it("should round-trip audio", () => {
    const storage = memoryStorage();
    writeSentenceMedia(storage, "audio");
    expect(readSentenceMedia(storage)).toBe("audio");
  });

  it("should ignore an unknown stored value", () => {
    expect(readSentenceMedia(memoryStorage({ [SENTENCE_MEDIA_KEY]: "bogus" }))).toBe("video");
  });

  it("should default to video when storage throws", () => {
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
    };
    expect(readSentenceMedia(throwing)).toBe("video");
  });
});

describe("effectiveSentenceMedia", () => {
  it("should play video when chosen and playable", () => {
    expect(effectiveSentenceMedia("video", true)).toBe("video");
  });

  it("should fall back to audio when the device cannot play the clip", () => {
    expect(effectiveSentenceMedia("video", false)).toBe("audio");
  });

  it("should keep audio when chosen", () => {
    expect(effectiveSentenceMedia("audio", true)).toBe("audio");
  });
});

describe("videoMimeType", () => {
  it("should name H.264 for mp4", () => {
    expect(videoMimeType("clip.MP4")).toBe('video/mp4; codecs="avc1.640028"');
  });

  it("should name webm", () => {
    expect(videoMimeType("clip.webm")).toBe("video/webm");
  });

  it("should be empty for an unknown extension", () => {
    expect(videoMimeType("clip")).toBe("");
  });
});

describe("escapeAttr", () => {
  it("should escape quotes, ampersands and angle brackets", () => {
    expect(escapeAttr('a"&<b.opus')).toBe("a&quot;&amp;&lt;b.opus");
  });
});
