import { useMessages } from "gt-react";
import { use, useEffect, useState, type ReactNode } from "react";
import { useComposerDraftStore, type ComposerThreadTarget } from "../composerDraftStore";
import { HiddenThreadContext } from "../components/chat/backgroundThread";
import { resolveEmptyGreetingDuck } from "./bootDuckCatalog";
import { useEvieDress } from "./evieEasterEggs";
import { lastGreetingKey, pickEvieGreeting } from "./evieGreeting";
import { EvieRobot } from "./EvieRobot";
import { useIsEvieTheme } from "./useIsEvieTheme";
import "./evie-empty-greeting.css";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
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
  const dress = useEvieDress();
  const [greeting] = useState(pickEvieGreeting);
  const [sceneInit] = useState(() => resolveEmptyGreetingDuck());
  const { scene } = sceneInit;

  // Play a single crisp wake sequence on mount (unless landing immediately from boot splash or
  // reduced-motion is on), then rest still while remaining interactive to pointer & clicks.
  const [playing, setPlaying] = useState(() => sceneInit.playOnMount && !prefersReducedMotion());

  const typing = useComposerDraftStore(
    (store) => target !== null && !!store.getComposerDraft(target)?.prompt.length,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remember only greetings committed to the screen
  useEffect(() => {
    try {
      localStorage.setItem(lastGreetingKey, greeting.line);
    } catch {}
  }, [greeting]);

  function handleWakeSettled() {
    setPlaying(false);
  }

  const greetingText = m(greeting.line);
  const hasTrailingCjkPunctuation = /[。！？]$/.test(greetingText.trim());

  return (
    <div
      data-evie-greeting=""
      data-typing={typing || undefined}
      className="flex min-w-0 max-w-full flex-col items-center gap-2 px-4"
    >
      <div
        className="flex max-w-full items-center justify-center gap-3"
        style={hasTrailingCjkPunctuation ? { paddingInlineStart: "0.45em" } : undefined}
      >
        <span
          data-evie-mascot=""
          data-evie-scene={scene.id}
          data-evie-state={playing ? "playing" : "settled"}
          className="inline-flex shrink-0 select-none"
        >
          <span data-evie-empty-robot="" className="relative block size-20 shrink-0">
            <EvieRobot
              size={80}
              interactive
              typing={typing}
              dress={dress}
              scene={scene.id}
              playWakeOnMount={sceneInit.playOnMount}
              onWakeSettled={handleWakeSettled}
            />
          </span>
        </span>
        <h1
          data-evie-greeting-headline="true"
          className="min-w-0 text-left leading-snug font-semibold tracking-tight text-balance"
        >
          {greetingText}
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
