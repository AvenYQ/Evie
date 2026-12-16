import type { ReactNode } from "react";
import { vi } from "vite-plus/test";
import { DEFAULT_LOCALE } from "~/i18n/locales";
import "~/i18n/initializeI18n";

// GT reads navigator.languages when Node has no document to store its locale cookie.
vi.spyOn(navigator, "languages", "get").mockReturnValue([DEFAULT_LOCALE]);

// Render English sources in headless unit tests without wrapping every render in <GTProvider>.
vi.mock("gt-react", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react")>();
  const testing = await import("gt-react/testing");
  testing.initializeGT({ defaultLocale: DEFAULT_LOCALE });
  const sourceGT = await testing.getGT();
  return {
    ...gt,
    useGT: () => sourceGT,
    useMessages: () => gt.mSource,
    useLocale: () => DEFAULT_LOCALE,
    getLocale: () => DEFAULT_LOCALE,
    setLocale: async () => {},
    onLocaleChange: () => () => {},
    getMessages: async () => gt.mSource,
    T: ({ children }: { children?: ReactNode }) => children ?? null,
    Var: ({ children }: { children?: ReactNode }) => children ?? null,
    GTProvider: ({ children }: { children?: ReactNode }) => children ?? null,
  };
});
