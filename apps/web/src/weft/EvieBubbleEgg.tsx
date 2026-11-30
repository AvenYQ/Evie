import { useState } from "react";

import { countFreshMessage, isMilestone, isThanks } from "./evieEasterEggs";
import { useIsEvieTheme } from "./useIsEvieTheme";
import "./evie-easter-eggs.css";

type Egg = { readonly kind: "hearts" } | { readonly kind: "confetti"; readonly count: number };

const HEART =
  "M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.8 4.5c2.2 0 3.6 1.3 5.2 3.2 1.6-1.9 3-3.2 5.2-3.2 3.8 0 5.9 3.9 4.4 7.3C19.5 16.4 12 21 12 21z";

/** Fixed scatter, so the burst looks the same every time and needs no randomness in render. */
const CONFETTI = Array.from({ length: 24 }, (_, index) => {
  const angle = (index / 24) * Math.PI * 2 + (index % 3) * 0.35;
  const reach = 56 + (index % 4) * 18;
  return {
    dx: Math.round(Math.cos(angle) * reach),
    dy: Math.round(Math.sin(angle) * reach - 28),
    spin: ((index * 137) % 720) - 360,
    tone: index % 4,
    id: `bit-${index}`,
  };
});

/**
 * In the Evie theme, your own new message can set off a small one-time surprise: hearts when it
 * says thanks, confetti on a milestone count of messages sent from this device.
 */
export function EvieBubbleEgg(props: {
  readonly messageId: string;
  readonly text: string;
  readonly createdAt: string;
}) {
  return useIsEvieTheme() ? <BubbleEgg {...props} /> : null;
}

function pickEgg(messageId: string, text: string, createdAt: string): Egg | null {
  const count = countFreshMessage(messageId, createdAt);
  if (count === null || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  if (isMilestone(count)) return { kind: "confetti", count };
  return isThanks(text) ? { kind: "hearts" } : null;
}

function BubbleEgg({ messageId, text, createdAt }: Parameters<typeof EvieBubbleEgg>[0]) {
  // Decided once when the bubble mounts: only a message that just arrived can set one off.
  const [egg, setEgg] = useState<Egg | null>(() => pickEgg(messageId, text, createdAt));
  if (egg === null) return null;
  return (
    <span
      aria-hidden
      data-evie-egg={egg.kind}
      className="pointer-events-none absolute inset-0"
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget.lastElementChild) setEgg(null);
      }}
    >
      {egg.kind === "hearts"
        ? [0, 1, 2, 3, 4].map((index) => (
            <svg
              key={index}
              viewBox="0 0 24 24"
              data-egg-heart={index % 2 === 0 ? "violet" : "lime"}
              style={{
                left: `${18 + index * 14}px`,
                animationDelay: `${index * 90}ms`,
                ["--dx" as string]: `${(index - 2) * 9}px`,
                ["--rot" as string]: `${(index - 2) * 10}deg`,
              }}
            >
              <path d={HEART} />
            </svg>
          ))
        : [
            ...CONFETTI.map((bit) => (
              <span
                key={bit.id}
                data-egg-bit={bit.tone}
                style={{
                  ["--dx" as string]: `${bit.dx}px`,
                  ["--dy" as string]: `${bit.dy}px`,
                  ["--rot" as string]: `${bit.spin}deg`,
                }}
              />
            )),
            <span key="badge" data-egg-badge="">
              {egg.count} 🎉
            </span>,
          ]}
    </span>
  );
}
