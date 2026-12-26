// Evie Visor app icon used on settings & integration cards.
import evieIconUrl from "~/weft/evie-sidebar-mark.svg";

export function T3AppIcon(props: { readonly className?: string }) {
  return <img src={evieIconUrl} alt="" className={props.className} />;
}
