import { useMessages } from "gt-react";
import { use, useEffect, useRef, useState, type ReactNode } from "react";
import { useComposerDraftStore, type ComposerThreadTarget } from "../composerDraftStore";
import { HiddenThreadContext } from "../components/chat/backgroundThread";
import { resolveEmptyGreetingDuck, type BootDuckMediaSpec } from "./bootDuckCatalog";
import { lastGreetingKey, pickEvieGreeting } from "./evieGreeting";
import { useIsEvieTheme } from "./useIsEvieTheme";
import "./evie-empty-greeting.css";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function SinglePassDuckVideo({
  scene,
  onSettled,
}: {
  readonly scene: BootDuckMediaSpec;
  readonly onSettled: () => void;
}) {
  const [videoLive, setVideoLive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const settledRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives imperative HTMLVideoElement playback and safety timer until one pass finishes
  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    const finish = () => {
      if (settledRef.current) return;
      settledRef.current = true;
      onSettled();
    };
    const safetyTimer = window.setTimeout(finish, scene.durationMs + 900);
    try {
      video.currentTime = 0;
    } catch {}
    try {
      const promise = video.play();
      if (promise && typeof promise.catch === "function") {
        promise.catch(finish);
      }
    } catch {
      finish();
    }
    return () => {
      window.clearTimeout(safetyTimer);
      try {
        video.pause();
      } catch {}
    };
  }, [onSettled, scene.durationMs]);

  const handleDone = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    onSettled();
  };

  return (
    <>
      <img
        data-evie-empty-poster=""
        data-hidden={videoLive || undefined}
        src={scene.firstFrameUrl}
        alt=""
        aria-hidden="true"
      />
      <video
        ref={videoRef}
        data-evie-empty-video=""
        data-live={videoLive || undefined}
        src={scene.videoUrl}
        poster={scene.firstFrameUrl}
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
        onPlaying={() => setVideoLive(true)}
        onEnded={handleDone}
        onError={handleDone}
      />
    </>
  );
}

export function EvieEmptyGreeting({
  target,
  children,
}: {
  target: ComposerThreadTarget | null;
  children?: ReactNode;
}) {
  const hidden = use(HiddenThreadContext);
  return hidden ? null : <Greeting target={target}>{children}</Greeting>;
}

function Greeting({
  target,
  children,
}: {
  target: ComposerThreadTarget | null;
  children?: ReactNode;
}) {
  const m = useMessages();
  const [greeting] = useState(pickEvieGreeting);
  const [duckInit] = useState(() => resolveEmptyGreetingDuck());
  const { scene } = duckInit;

  // Play at most once on mount (unless we just landed from the launch animation or reduced-motion
  // is on), then settle permanently on the transparent final frame — never loop.
  const [playing, setPlaying] = useState(() => duckInit.playOnMount && !prefersReducedMotion());
  const [playRun, setPlayRun] = useState(0);

  const typing = useComposerDraftStore(
    (store) => target !== null && !!store.getComposerDraft(target)?.prompt.length,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remember only greetings committed to the screen
  useEffect(() => {
    try {
      localStorage.setItem(lastGreetingKey, greeting.line);
    } catch {}
  }, [greeting]);

  function handleSettled() {
    setPlaying(false);
  }

  function handleReplayClick() {
    if (prefersReducedMotion()) return;
    setPlaying(true);
    setPlayRun((run) => run + 1);
  }

  return (
    <div
      data-evie-greeting=""
      data-typing={typing || undefined}
      className="flex min-w-0 max-w-full flex-col items-center gap-2 px-4"
    >
      <div className="flex max-w-full items-center justify-center gap-3">
        <span
          data-evie-mascot=""
          data-evie-scene={scene.id}
          data-evie-state={playing ? "playing" : "settled"}
          onClick={handleReplayClick}
          className="inline-flex shrink-0 cursor-pointer select-none"
        >
          <span data-evie-empty-duck="" className="relative block size-20 shrink-0">
            {playing ? (
              <SinglePassDuckVideo key={playRun} scene={scene} onSettled={handleSettled} />
            ) : (
              <img data-evie-empty-still="" src={scene.lastFrameUrl} alt="" aria-hidden="true" />
            )}
          </span>
        </span>
        <h1 className="min-w-0 text-left leading-snug font-semibold tracking-tight text-balance">
          {m(greeting.line)}
        </h1>
      </div>
      {children}
    </div>
  );
}

export function ThemedEmptyPlaceholder({
  target,
  children,
}: {
  target: ComposerThreadTarget | null;
  children?: ReactNode;
}) {
  return useIsEvieTheme() && target !== null ? <EvieEmptyGreeting target={target} /> : children;
}
