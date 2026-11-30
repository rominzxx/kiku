import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { useCardContext } from "#/src/contexts/CardContext";
import { useGeneralContext } from "#/src/contexts/GeneralContext";
import {
  effectiveSentenceMedia,
  readSentenceMedia,
  type SentenceMedia,
  videoMimeType,
  writeSentenceMedia,
} from "#/src/lib/sentence-video";

/**
 * Plays a card's SentenceVideo clip in the picture area, or its sentence audio, by this device's
 * choice. The clip falls back to the sentence audio where the device cannot decode it (desktop
 * Anki has no H.264), and a blocked autoplay (iOS) leaves a tap-to-play button.
 */
export function SentenceVideoPlayer(props: { videoSrc: string; poster: string }) {
  const { $card } = useCardContext();
  const { logger } = useGeneralContext();
  const [$chosen, $setChosen] = createSignal<SentenceMedia>(readSentenceMedia(localStorage));
  const [$playable, $setPlayable] = createSignal(true);
  const [$needsTap, $setNeedsTap] = createSignal(false);
  const $media = createMemo(() => effectiveSentenceMedia($chosen(), $playable()));
  let video: HTMLVideoElement | undefined;

  const sentenceAudio = () => {
    const el = $card.sentenceAudios?.[0];
    return el instanceof HTMLAudioElement ? el : undefined;
  };

  const stopAll = () => {
    video?.pause();
    sentenceAudio()?.pause();
  };

  const play = () => {
    stopAll();
    $setNeedsTap(false);
    const el = $media() === "video" ? video : sentenceAudio();
    if (!el) return;
    el.currentTime = 0;
    el.play().catch((err: unknown) => {
      logger.info("[SentenceVideo] autoplay blocked:", err);
      $setNeedsTap(true);
    });
  };

  onMount(() => {
    const mime = videoMimeType(props.videoSrc);
    if (video && mime && video.canPlayType(mime) === "") {
      logger.info("[SentenceVideo] this device cannot play", mime);
      $setPlayable(false);
    }
  });

  const onError = () => {
    logger.info("[SentenceVideo] video failed to load; using sentence audio");
    $setPlayable(false);
  };

  // Autoplay where Kiku plays sentence audio: the back, once the card is ready.
  createEffect(
    on(
      () => [$card.side, $card.ready, $media(), $card.sentenceAudios] as const,
      ([side, ready]) => {
        if (side === "back" && ready) play();
      },
    ),
  );

  onCleanup(stopAll);

  const toggle = (e: MouseEvent) => {
    e.stopPropagation();
    const next: SentenceMedia = $chosen() === "video" ? "audio" : "video";
    writeSentenceMedia(localStorage, next);
    $setChosen(next);
  };

  return (
    <div
      class="sentence-video picture-field-container"
      data-has-picture="true"
      data-media={$media()}
    >
      <Show
        when={$playable()}
        fallback={
          <Show when={props.poster}>
            <img
              class="sentence-video-element w-full h-full object-contain"
              src={props.poster}
              alt=""
            />
          </Show>
        }
      >
        <video
          ref={(el) => (video = el)}
          class="sentence-video-element w-full h-full object-contain"
          src={props.videoSrc}
          poster={props.poster || undefined}
          preload="metadata"
          playsinline
          controls={$media() === "video"}
          on:error={onError}
          on:click={(e) => e.stopPropagation()}
        />
      </Show>
      <Show when={$needsTap()}>
        <button
          class="sentence-video-tap btn btn-circle absolute inset-0 m-auto"
          aria-label="Play"
          on:click={(e) => {
            e.stopPropagation();
            play();
          }}
        >
          ▶
        </button>
      </Show>
      <button
        class="sentence-video-toggle btn btn-xs absolute top-2 right-2"
        title={$playable() ? "Switch between video and sentence audio" : "Video not supported here"}
        disabled={!$playable()}
        on:click={toggle}
      >
        {$media() === "video" ? "Video" : "Audio"}
        {!$playable() && " (video not supported here)"}
      </button>
    </div>
  );
}
