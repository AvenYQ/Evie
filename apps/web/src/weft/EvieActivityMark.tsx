import { BrainIcon } from "lucide-react";
import { EvieToolMark } from "./EvieToolMark";
import { EvieWordmark } from "./EvieWordmark";
import { useIsEvieTheme } from "./useIsEvieTheme";

export function EvieActivityMark({
  className,
  mood = "work",
  live,
}: {
  className: string;
  mood?: "work" | "think";
  live?: boolean | undefined;
}) {
  if (useIsEvieTheme()) return <EvieToolMark className={className} live={live} mood={mood} />;
  return mood === "think" ? (
    <BrainIcon className={className} aria-hidden />
  ) : (
    <EvieWordmark className={className} />
  );
}
