import { useLocale } from "gt-react";

export function useIsZhLocale(): boolean {
  const locale = useLocale();
  return locale.toLowerCase().startsWith("zh");
}

export function zhEn(isZh: boolean, zh: string, en: string): string {
  return isZh ? zh : en;
}
