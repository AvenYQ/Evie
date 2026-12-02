import { useMessages } from "gt-react";
import { use, useEffect, useState, type ReactNode } from "react";
import { useComposerDraftStore, type ComposerThreadTarget } from "../composerDraftStore";
import { HiddenThreadContext } from "../components/chat/backgroundThread";
import { EvieToolMark } from "./EvieToolMark";
import { lastGreetingKey, pickEvieGreeting } from "./evieGreeting";
import { useIsEvieTheme } from "./useIsEvieTheme";
import { useEvieDress } from "./evieEasterEggs";
import "./evie-empty-greeting.css";

function observeGreeting(element: HTMLDivElement | null) {
  if (!element) return;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const eyes = element.querySelectorAll('[data-part="eye"]');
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
    if (motion.matches) return;
    timer = window.setInterval(() => {
      animations = Array.from(eyes, (eye) =>
        eye.animate(
          [
            { transform: "scaleY(1)" },
            { transform: "scaleY(.08)", offset: 0.4 },
            { transform: "scaleY(1)" },
          ],
          { duration: 500, easing: "ease-out" },
        ),
      );
    }, 7000);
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
  const typing = useComposerDraftStore(
    (store) => target !== null && !!store.getComposerDraft(target)?.prompt.length,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remember only greetings committed to the screen
  useEffect(() => {
    try {
      localStorage.setItem(lastGreetingKey, greeting.line);
    } catch {}
  }, [greeting]);
  return (
    <div
      data-evie-greeting=""
      data-typing={typing || undefined}
      className="flex min-w-0 max-w-full flex-col items-center gap-2 px-4"
    >
      <div ref={observeGreeting} className="flex max-w-full items-center justify-center gap-3">
        <EvieToolMark className="size-11.5 shrink-0" dress={dress} />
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
