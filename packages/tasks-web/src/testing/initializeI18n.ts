import type { ReactNode } from "react";
import { vi } from "vite-plus/test";
import { DEFAULT_LOCALE } from "~/i18n/locales";
import { initializeI18n } from "~/i18n/initializeI18n";

// GT reads navigator.languages when Node has no document to store its locale cookie.
vi.spyOn(navigator, "languages", "get").mockReturnValue([DEFAULT_LOCALE]);
initializeI18n();

// Render English sources in headless unit tests without wrapping every render in <GTProvider>.
vi.mock("gt-react", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react")>();
  const testing = await import("gt-react/testing");
  const sourceGT = await testing.getGT();
  return {
    ...gt,
    useGT: () => sourceGT,
    useMessages: () => gt.mFallback,
    useLocale: () => DEFAULT_LOCALE,
    T: ({ children }: { children?: ReactNode }) => children ?? null,
    Var: ({ children }: { children?: ReactNode }) => children ?? null,
    GTProvider: ({ children }: { children?: ReactNode }) => children ?? null,
  };
});
