/**
 * Spacing and tone of our sidebar parts, copied off upstream's Search row (`SidebarThreadHeader`)
 * so our rows line up with it. Take spacing from here only; `sidebarAlignment.test.tsx` measures
 * the result in a real browser. Tailwind sees literal class names, so write out both forms of a
 * value that two forms need; the test keeps them equal.
 */

/** Row height: the Search row's `h-8`, also `SidebarMenuButton`'s default size. */
export const SIDEBAR_ROW_HEIGHT = "h-8";

/**
 * Horizontal inset of a row's content: the Search row's `px-2`, hard-coded
 * there by upstream. `SidebarMenuButton` insets by `--sidebar-row-content-inset`
 * (0.625rem) instead; `SIDEBAR_MENU_SCOPE` sets that to this value.
 */
export const SIDEBAR_ROW_INSET = "px-2";
/** The end side of `SIDEBAR_ROW_INSET`, for a row whose action sits at its end. */
export const SIDEBAR_ROW_INSET_END = "pe-2";

/**
 * Icon size: `--sidebar-icon-size` (18px; upstream's Search icon was `size-4`). `SidebarMenuButton`'s icons, the sidebar toggle and the Search icon
 * read the variable too, so changing it resizes every sidebar icon.
 */
export const SIDEBAR_ICON_SIZE = "size-(--sidebar-icon-size)";

/** A section header's chevron: a fixed 14px, not a row icon. */
export const SIDEBAR_SECTION_CHEVRON_SIZE = "size-3.5";

/**
 * A bot's face slot in a sidebar row: the icon size, so names line up with other
 * labels. The face overflows it at 1.25 times the icon size, a shape character at
 * 1.5 (`BotAvatar` draws it a fifth larger). Its pixel `size` still picks its detail.
 */
export const SIDEBAR_BOT_FACE_SLOT =
  "flex size-(--sidebar-icon-size) shrink-0 items-center justify-center [&>svg.cbc]:size-[calc(var(--sidebar-icon-size)*1.5)]";

/** Gap from icon to text: the Search row's `gap-2`, the value of `--sidebar-control-gap`. */
export const SIDEBAR_ICON_GAP = "gap-2";

/**
 * On the container of our `SidebarMenuButton` rows: the Search row's inset and gap, plus resting
 * text tone in place of the button's own. `:where()` keeps those rules as specific as the button's
 * resting classes, so its hover and active states still win.
 */
export const SIDEBAR_MENU_SCOPE =
  "[--sidebar-row-content-inset:--spacing(2)] [--sidebar-control-gap:--spacing(2)] [&_:where([data-sidebar=menu-button])]:font-normal [&_:where([data-sidebar=menu-button])]:text-sidebar-muted-foreground";

/**
 * Our menus space rows by `SidebarMenu`'s `gap-1`. A compact thread row sits
 * in upstream's thread list instead, which spaces rows by `gap-px`, so this
 * adds the 3px left over below the row.
 */
export const SIDEBAR_LIST_ROW_SPACING = "pb-0.75";

/** `contain-intrinsic-size` of a compact row in upstream's list: `SIDEBAR_ROW_HEIGHT`. */
export const SIDEBAR_LIST_ROW_INTRINSIC_SIZE = "[contain-intrinsic-size:auto_--spacing(8)]";

/**
 * Gap between sections (the nav rows, Projects, Threads), on top of each of
 * ours: `--sidebar-content-inset`, the one inset upstream keeps
 * between stacked sidebar groups (`SidebarContent`).
 */
export const SIDEBAR_SECTION_GAP = "pt-(--sidebar-content-inset)";

/** From a section header to its first row: the row gap, as if the header were a row. */
export const SIDEBAR_SECTION_HEADER_GAP = "pt-1";

/**
 * Above the nav rows: the row gap, so they continue upstream's Search row,
 * which ends its header container without spacing of its own.
 */
export const SIDEBAR_AFTER_SEARCH_GAP = "pt-1";

/**
 * In `SidebarProvider`'s and the sidebar's style: starts the toggle's icon where row icons start.
 * The macOS desktop app sets `--workspace-controls-left` after this to clear the traffic lights;
 * collapsed page titles follow the toggle. See `SidebarControl` and `SidebarChromeHeader`.
 */
export const SIDEBAR_TOGGLE_ALIGNMENT = {
  "--workspace-controls-left":
    "calc(env(safe-area-inset-left) + var(--sidebar-content-inset) + var(--spacing) * 2 - (var(--workspace-titlebar-control-size) - var(--sidebar-icon-size)) / 2 - 1px)",
} as const;

/**
 * Text of a row at rest (nav, Projects and thread rows): the Search row's
 * `text-sidebar-muted-foreground`, at regular weight. The Up.computer theme
 * sets that token to V1's row tone. `SIDEBAR_MENU_SCOPE` gives it to our
 * `SidebarMenuButton` rows.
 */
export const SIDEBAR_ROW_TEXT = "font-normal text-sidebar-muted-foreground";

/**
 * On upstream's Search row: its input at `SIDEBAR_ROW_TEXT`'s weight. The
 * `input` in the selector outranks `SidebarInput`'s own `font-medium` rule.
 */
export const SIDEBAR_SEARCH_ROW_TEXT = "[&_input[data-slot=input]]:font-normal";

/** Section titles and icon buttons at rest: one step dimmer than `SIDEBAR_ROW_TEXT`. */
export const SIDEBAR_DIM_TEXT = "text-sidebar-muted-foreground/80";

/**
 * An icon button in one of our rows or section headers (New thread, Add project, a row's "…"):
 * dim like a section title, bright on hover or keyboard focus, icon a fixed 16px. Each place
 * keeps its own reveal rule.
 */
export const SIDEBAR_ACTION_BUTTON = `inline-flex size-5 shrink-0 [&>svg]:size-4 cursor-pointer items-center justify-center rounded-md ${SIDEBAR_DIM_TEXT} outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`;
