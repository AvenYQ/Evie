import { vi } from "vite-plus/test";
import { DEFAULT_LOCALE } from "~/i18n/locales";
import { initializeI18n } from "~/i18n/initializeI18n";

// GT reads navigator.languages when Node has no document to store its locale cookie.
vi.spyOn(navigator, "languages", "get").mockReturnValue([DEFAULT_LOCALE]);
initializeI18n(() => {});
