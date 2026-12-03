import { useSyncExternalStore } from "react";
import { getI18nSnapshot, subscribeI18n } from "../i18n/runtime";

export interface WeftMessages {
  readonly current: string;
  readonly resetsIn: (duration: string) => string;
  readonly remaining: string;
  readonly usedPercent: (percent: number) => string;
  readonly lastDay: string;
  readonly last30Days: string;
  readonly todayEst: string;
  readonly resetCredits: string;
  readonly resetCreditsCount: (count: number) => string;
  readonly tokenActivity: string;
  readonly allDominant: string;
  readonly currentAgent: string;
  readonly noActivity: string;
  readonly recentWeeks: (weeks: number) => string;
  readonly dominantLabel: (provider: string) => string;
}

const EN_MESSAGES: WeftMessages = {
  current: "Current",
  resetsIn: (duration) => `Resets in ${duration}`,
  remaining: "left",
  usedPercent: (percent) => `${percent}% used`,
  lastDay: "Today",
  last30Days: "30d Tokens",
  todayEst: "Today est.",
  resetCredits: "Resets",
  resetCreditsCount: (count) => `${count}`,
  tokenActivity: "Token activity",
  allDominant: "All",
  currentAgent: "Current",
  noActivity: "No activity",
  recentWeeks: (weeks) => `Last ${weeks}w`,
  dominantLabel: (provider) => `Top: ${provider}`,
};

const CATALOG: Readonly<Record<string, WeftMessages>> = {
  en: EN_MESSAGES,
  zh: {
    current: "当前",
    resetsIn: (duration) => `${duration}后重置`,
    remaining: "剩余",
    usedPercent: (percent) => `已用 ${percent}%`,
    lastDay: "今日 Tokens",
    last30Days: "30 天 Tokens",
    todayEst: "今日估算",
    resetCredits: "额度重置",
    resetCreditsCount: (count) => `${count} 次`,
    tokenActivity: "Token 活动",
    allDominant: "全部主力",
    currentAgent: "当前",
    noActivity: "无记录",
    recentWeeks: (weeks) => `近 ${weeks} 周`,
    dominantLabel: (provider) => `主力 ${provider}`,
  },
  de: {
    ...EN_MESSAGES,
    current: "Aktuell",
    resetsIn: (duration) => `Wird in ${duration} zurückgesetzt`,
  },
  es: {
    ...EN_MESSAGES,
    current: "Actual",
    resetsIn: (duration) => `Se restablece en ${duration}`,
  },
  fr: {
    ...EN_MESSAGES,
    current: "Actuel",
    resetsIn: (duration) => `Réinitialisation dans ${duration}`,
  },
  ja: {
    ...EN_MESSAGES,
    current: "現在",
    resetsIn: (duration) => `${duration}後にリセット`,
  },
  ko: {
    ...EN_MESSAGES,
    current: "현재",
    resetsIn: (duration) => `${duration} 후 재설정`,
  },
  "pt-BR": {
    ...EN_MESSAGES,
    current: "Atual",
    resetsIn: (duration) => `Redefine em ${duration}`,
  },
  ru: {
    ...EN_MESSAGES,
    current: "Текущий",
    resetsIn: (duration) => `Сброс через ${duration}`,
  },
  sv: {
    ...EN_MESSAGES,
    current: "Aktuell",
    resetsIn: (duration) => `Återställs om ${duration}`,
  },
};

function resolveWeftMessages(locale: string): WeftMessages {
  const exact = CATALOG[locale];
  if (exact) return exact;
  const base = locale.split("-")[0];
  if (base) {
    const match = CATALOG[base];
    if (match) return match;
  }
  return CATALOG.en!;
}

export function useWeftMessages(): WeftMessages {
  const { locale } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  return resolveWeftMessages(locale);
}
