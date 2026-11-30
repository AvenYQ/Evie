import evieMarkUrl from "./evie-sidebar-mark.svg";
import { EvieToolMark } from "./EvieToolMark";
import { useEvieDress } from "./evieEasterEggs";
import { useIsEvieTheme } from "./useIsEvieTheme";

export function EvieWordmark({ className }: { className?: string }) {
  const isEvieTheme = useIsEvieTheme();
  const dress = useEvieDress();
  return (
    <span className={className}>
      {isEvieTheme && dress !== null ? (
        <EvieToolMark className="size-5 shrink-0" dress={dress} />
      ) : (
        <img src={evieMarkUrl} alt="" className="size-5 shrink-0" />
      )}
      {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
      <span className="[text-box:trim-both_cap_alphabetic]">{"Evie"}</span>
    </span>
  );
}
