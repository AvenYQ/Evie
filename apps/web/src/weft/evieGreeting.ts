import { msg } from "gt-react";

const lines = {
  morning: [
    msg("Morning! My coffee just finished compiling."),
    msg("First bug of the day. Shall we fix it before it wakes up?"),
    msg("Morning. Give me a minute to boot my feathers."),
    msg("Fresh day, fresh stack trace. What have you got?"),
    msg("You're my first commit of the day. What's the plan?"),
  ],
  noon: [
    msg("Lunch break? I can watch the build."),
    msg("One little patch, then sandwiches. Pinky promise."),
    msg("Got a bite-sized bug for lunch?"),
  ],
  afternoon: [
    msg("Afternoon slump? Slide the keyboard my way."),
    msg("Three o'clock. Time to look extremely productive."),
    msg("Tea's brewing. Which TODO should we tackle?"),
    msg("How's that progress bar looking? Need a beak?"),
  ],
  evening: [
    msg("Evening! Any loose threads to tie up?"),
    msg("Clocked out yet? My shift has feathers."),
    msg("Lovely evening for a refactor. Or a snack."),
    msg("It's getting dark. Got an easy one for me?"),
  ],
  night: [
    msg("You're still up? I'll keep the little lamp on."),
    msg("Let's leave a note for our better-rested selves."),
    msg("Shh. The whole repo's asleep except us."),
    msg("Late-night bugs are sneaky. I've got my eye on them."),
  ],
  monday: [
    msg("Monday. Let's warm up on a small patch."),
    msg("Remember where we left Friday's mystery?"),
  ],
  friday: [
    msg("Friday rule: tiny fixes. The dragons can wait."),
    msg("Let's get this shipped before the weekend."),
  ],
  weekend: [
    msg("Weekend coding? Scoot over, I'm in."),
    msg("Weekend mode. Fun projects only."),
    msg("No rush today. Let's see where this goes."),
  ],
  any: [
    msg("Oh, hey. What am I getting into this time?"),
    msg("Are we fixing something or making something?"),
    msg("I've got my most convincing thinking face on."),
    msg("You bring the idea. I'll bring the diff."),
    msg("Which file needs a little peck?"),
    msg("Quack. That's duck for “I'm listening.”"),
    msg("Hey again. Let's keep the database in one piece."),
    msg("I'm all ears. Figuratively."),
  ],
  subs: [
    msg("Give me the gist. I'll take it from there."),
    msg("Mention a file with @ and I'll take a peek."),
    msg("Need a starting point? Try the box below."),
    msg("A little detail gives me better aim."),
  ],
};

export const lastGreetingKey = "evie.greet.last";

function sample(items: readonly string[]) {
  return items[Math.floor(Math.random() * items.length)]!;
}

export function pickEvieGreeting(now = new Date()) {
  const hour = now.getHours();
  const slot =
    hour < 5
      ? "night"
      : hour < 11
        ? "morning"
        : hour < 14
          ? "noon"
          : hour < 18
            ? "afternoon"
            : hour < 23
              ? "evening"
              : "night";
  const day = now.getDay();
  const contextual = Math.random() < 0.6;
  const pool: string[] = contextual ? [...lines[slot]] : [...lines.any];
  if (contextual) {
    if (day === 0 || day === 6) pool.push(...lines.weekend, ...lines.weekend);
    if (day === 1) pool.push(...lines.monday);
    if (day === 5) pool.push(...lines.friday);
  }
  let last: string | null = null;
  try {
    last = localStorage.getItem(lastGreetingKey);
  } catch {}
  return { line: sample(pool.filter((line) => line !== last)), sub: sample(lines.subs) };
}
