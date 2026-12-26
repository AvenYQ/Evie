import { EvieRobot } from "./EvieRobot";
import { useEvieDress } from "./evieEasterEggs";
import { useIsEvieTheme } from "./useIsEvieTheme";

export function EvieWordmark({ className }: { className?: string }) {
  const isEvieTheme = useIsEvieTheme();
  const dress = useEvieDress();
  return (
    <span className={className}>
      <EvieRobot sidebar size={20} dress={isEvieTheme ? dress : null} className="size-5 shrink-0" />
      {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
      <span className="[text-box:trim-both_cap_alphabetic]">{"Evie"}</span>
    </span>
  );
}
