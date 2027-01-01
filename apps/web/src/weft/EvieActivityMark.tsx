import { BrainIcon } from "lucide-react";
import { EvieDotMatrixSignal } from "./EvieDotMatrixSignal";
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
  if (live) {
    return (
      <EvieDotMatrixSignal
        pattern={mood === "think" ? "think" : "work"}
        live
        className={className}
      />
    );
  }
  return mood === "think" ? (
    <BrainIcon className={className} aria-hidden />
  ) : (
    <EvieWordmark className={className} />
  );
}
