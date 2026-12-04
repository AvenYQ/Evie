import { useMessages } from "gt-react";
import { use, useEffect, useRef, useState, type ReactNode } from "react";
import { useComposerDraftStore, type ComposerThreadTarget } from "../composerDraftStore";
import { HiddenThreadContext } from "../components/chat/backgroundThread";
import { EvieToolMark } from "./EvieToolMark";
import { lastGreetingKey, pickEvieGreeting } from "./evieGreeting";
import { useIsEvieTheme } from "./useIsEvieTheme";
import { useEvieDress } from "./evieEasterEggs";
import "./evie-empty-greeting.css";

const POKE_HOP: Keyframe[] = [
  { transform: "translateY(0) scale(1, 1)", offset: 0, easing: "ease-in-out" },
  {
    transform: "translateY(4px) scale(1.07, 0.91)",
    offset: 0.18,
    easing: "cubic-bezier(.2,.8,.3,1)",
  },
  {
    transform: "translateY(-18px) scale(0.96, 1.05)",
    offset: 0.52,
    easing: "cubic-bezier(.5,0,.8,.4)",
  },
  { transform: "translateY(2px) scale(1.04, 0.95)", offset: 0.82, easing: "ease-out" },
  { transform: "translateY(0) scale(1, 1)", offset: 1 },
];

function observeGreeting(element: HTMLDivElement | null) {
  if (!element) return;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const duck = element.querySelector('[data-part="duck"]');
  let visible = false;
  let entered = false;
  let timer: number | undefined;
  let animations: Animation[] = [];
  function stop() {
    window.clearInterval(timer);
    for (const animation of animations) animation.cancel();
    animations = [];
  }
  function update() {
    stop();
    if (!visible || document.hidden) return;
    if (!entered && !motion.matches) {
      animations.push(
        element!.animate(
          [
            { opacity: 0, transform: "scale(.94) rotate(-1deg)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 450, easing: "cubic-bezier(.3,1.7,.5,1)" },
        ),
      );
    }
    entered = true;
    if (motion.matches || !duck) return;
    timer = window.setInterval(() => {
      animations = [
        duck.animate(
          [
            { transform: "translateY(0) rotate(0deg)" },
            { transform: "translateY(-2px) rotate(-3deg)", offset: 0.35 },
            { transform: "translateY(0) rotate(2deg)", offset: 0.7 },
            { transform: "translateY(0) rotate(0deg)" },
          ],
          { duration: 680, easing: "ease-in-out" },
        ),
      ];
    }, 7500);
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false;
    update();
  });
  observer.observe(element);
  motion.addEventListener("change", update);
  document.addEventListener("visibilitychange", update);
  return () => {
    stop();
    observer.disconnect();
    motion.removeEventListener("change", update);
    document.removeEventListener("visibilitychange", update);
  };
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
  const dress = useEvieDress();
  const mascotRef = useRef<HTMLSpanElement | null>(null);
  const typing = useComposerDraftStore(
    (store) => target !== null && !!store.getComposerDraft(target)?.prompt.length,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remember only greetings committed to the screen
  useEffect(() => {
    try {
      localStorage.setItem(lastGreetingKey, greeting.line);
    } catch {}
  }, [greeting]);
  function handlePoke() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const duck = mascotRef.current?.querySelector('[data-part="duck"]');
    duck?.animate(POKE_HOP, { duration: 540, easing: "linear" });
  }
  return (
    <div
      data-evie-greeting=""
      data-typing={typing || undefined}
      className="flex min-w-0 max-w-full flex-col items-center gap-2 px-4"
    >
      <div ref={observeGreeting} className="flex max-w-full items-center justify-center gap-3">
        <span
          ref={mascotRef}
          data-evie-mascot=""
          onClick={handlePoke}
          className="inline-flex shrink-0 cursor-pointer select-none"
        >
          <EvieToolMark variant="full" className="size-15 shrink-0" dress={dress} />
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
  children: ReactNode;
}) {
  return useIsEvieTheme() && target !== null ? <EvieEmptyGreeting target={target} /> : children;
}
