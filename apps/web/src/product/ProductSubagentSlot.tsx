import type {
  ExperimentalWebSubagentAvatarProps,
  ExperimentalWebSubagentCardProps,
  ExperimentalWebSubagentFooterProps,
} from "./WebFeature";
import { WEB_PRODUCT } from "./productEntry";

const SUBAGENT_CARDS = WEB_PRODUCT.features.flatMap((feature) =>
  feature.subagentCard ? [feature.subagentCard] : [],
);

export const hasProductSubagentAvatar = () => SUBAGENT_CARDS.length > 0;

export const hasProductSubagentCard = () =>
  SUBAGENT_CARDS.some((candidate) => candidate.card !== undefined);

export function ProductSubagentAvatar(props: ExperimentalWebSubagentAvatarProps) {
  const entry = SUBAGENT_CARDS[0];
  if (!entry) return null;
  return <entry.avatar {...props} />;
}

export function ProductSubagentCard(props: ExperimentalWebSubagentCardProps) {
  const entry = SUBAGENT_CARDS.find((candidate) => candidate.card !== undefined);
  if (!entry?.card) return null;
  return <entry.card {...props} />;
}

export function ProductSubagentFooter(props: ExperimentalWebSubagentFooterProps) {
  const entry = SUBAGENT_CARDS.find((candidate) => candidate.footer !== undefined);
  if (!entry?.footer) return null;
  return <entry.footer {...props} />;
}
