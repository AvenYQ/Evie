#!/usr/bin/env node
// Generates Evie Visor icons, Apple Icon Composer bundle, and pure-SVG web marks from SVG.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const ASSETS_DIR = import.meta.dirname;
const REPO_ROOT = NodePath.resolve(ASSETS_DIR, "../..");
const ICON_BUNDLE = NodePath.join(ASSETS_DIR, "Evie.icon");
const ICON_ASSETS_DIR = NodePath.join(ICON_BUNDLE, "Assets");
const WEB_PUBLIC_EVIE = NodePath.join(REPO_ROOT, "apps/web/public/evie");
const WEB_WEFT_DIR = NodePath.join(REPO_ROOT, "apps/web/src/weft");

const marketingRequire = NodeModule.createRequire(
  NodePath.join(REPO_ROOT, "apps/marketing/package.json"),
);
const sharp = marketingRequire("sharp");

/** Exact Apple macOS continuous squircle (824x824 centered inside 1024x1024). */
const APPLE_SQUIRCLE_PATH =
  "M348,100 L676,100 C863,100 924,161 924,348 L924,676 C924,863 863,924 676,924 L348,924 C161,924 100,863 100,676 L100,348 C100,161 161,100 348,100 Z";

/** Full-bleed continuous squircle for PWA / web icons (0..1024). */
const FULL_SQUIRCLE_PATH =
  "M308,0 L716,0 C948,0 1024,76 1024,308 L1024,716 C1024,948 948,1024 716,1024 L308,1024 C76,1024 0,948 0,716 L0,308 C0,76 76,0 308,0 Z";

/** Precision-milled Evie Visor geometry inside the 824px squircle coordinate space. */
const VISOR_OUTER_PATH =
  "M398,298 L626,298 C762,298 826,362 826,512 C826,662 762,726 626,726 L398,726 C262,726 198,662 198,512 C198,362 262,298 398,298 Z";
const VISOR_INNER_PATH =
  "M402,312 L622,312 C748,312 810,372 810,512 C810,652 748,712 622,712 L402,712 C276,712 214,652 214,512 C214,372 276,312 402,312 Z";

const LEFT_EYE_PATH =
  "M332,526 C334,474 366,448 408,450 C446,452 468,476 468,522 C468,544 456,554 440,550 C418,544 388,544 362,552 C344,557 331,546 332,526 Z";
const RIGHT_EYE_PATH =
  "M692,526 C690,474 658,448 616,450 C578,452 556,476 556,522 C556,544 568,554 584,550 C606,544 636,544 662,552 C680,557 693,546 692,526 Z";

/**
 * Pure SVG 1.1 Evie Visor renderer (zero SVG2 feDropShadow dependency so sharp/librsvg,
 * Chromium, Safari, and QuickLook render identically).
 */
function buildMasterSvg(options) {
  const { mode = "macos", small = false } = options;
  const isMacos = mode === "macos";
  const isFullTile = mode === "full-tile";
  const isSidebar = mode === "sidebar";

  const scale = isMacos ? 1 : 1024 / 824;
  const tx = isMacos ? 0 : -100 * scale;
  const ty = isMacos ? 0 : -100 * scale;
  const tilePath = isMacos ? APPLE_SQUIRCLE_PATH : FULL_SQUIRCLE_PATH;

  // At 16-32px (sidebar / favicon), slightly enlarge visor & eyes so the calm gaze stays razor clear.
  const visorTransform = small
    ? "translate(512 512) scale(1.06 1.08) translate(-512 -512)"
    : undefined;
  const eyeGlowStd = small ? 10 : 16;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <clipPath id="ev-clip-tile"><path d="${tilePath}"/></clipPath>
    <clipPath id="ev-clip-visor"><path d="${VISOR_INNER_PATH}"/></clipPath>
    ${
      isMacos
        ? `<filter id="ev-tile-shadow" x="-14%" y="-10%" width="128%" height="132%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="20" result="b1"/>
      <feOffset in="b1" dx="0" dy="20" result="o1"/>
      <feFlood flood-color="#0a0e18" flood-opacity="0.22" result="c1"/>
      <feComposite in="c1" in2="o1" operator="in" result="s1"/>
      <feGaussianBlur in="SourceAlpha" stdDeviation="6" result="b2"/>
      <feOffset in="b2" dx="0" dy="4" result="o2"/>
      <feFlood flood-color="#0a0e18" flood-opacity="0.14" result="c2"/>
      <feComposite in="c2" in2="o2" operator="in" result="s2"/>
      <feMerge>
        <feMergeNode in="s1"/>
        <feMergeNode in="s2"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>`
        : ""
    }
    <filter id="ev-eye-glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="${eyeGlowStd}" result="gb"/>
      <feFlood flood-color="#2ec8ff" flood-opacity="${small ? "0.85" : "0.78"}" result="gc"/>
      <feComposite in="gc" in2="gb" operator="in" result="glow"/>
      <feMerge>
        <feMergeNode in="glow"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <linearGradient id="ev-tile-bg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#fcfcfa"/>
      <stop offset="56%" stop-color="#f2f1ed"/>
      <stop offset="100%" stop-color="#e3e2dc"/>
    </linearGradient>
    <radialGradient id="ev-tile-sheen" cx="50%" cy="10%" r="64%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ev-bezel" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#b9b8b0"/>
      <stop offset="38%" stop-color="#d4d3cc"/>
      <stop offset="72%" stop-color="#eeede8"/>
      <stop offset="100%" stop-color="#ffffff"/>
    </linearGradient>
    <linearGradient id="ev-visor" x1="20%" y1="0%" x2="80%" y2="100%">
      <stop offset="0%" stop-color="#1a2030"/>
      <stop offset="38%" stop-color="#0b0e16"/>
      <stop offset="100%" stop-color="#05070b"/>
    </linearGradient>
    <linearGradient id="ev-glass-arc" x1="35%" y1="0%" x2="65%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="52%" stop-color="#b8dcff" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="ev-eye" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#f2ffff"/>
      <stop offset="36%" stop-color="#7ceaff"/>
      <stop offset="100%" stop-color="#1eaaff"/>
    </linearGradient>
    <radialGradient id="ev-ambient" cx="50%" cy="54%" r="48%">
      <stop offset="0%" stop-color="#32c8ff" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#05070b" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ev-rim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.92"/>
      <stop offset="50%" stop-color="#0f172a" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#0f172a" stop-opacity="${isSidebar ? "0.18" : "0.12"}"/>
    </linearGradient>
  </defs>
  ${
    isFullTile
      ? `<rect x="0" y="0" width="1024" height="1024" fill="url(#ev-tile-bg)"/>`
      : `<g${isMacos ? ' filter="url(#ev-tile-shadow)"' : ""}>
    <path d="${tilePath}" fill="url(#ev-tile-bg)"/>
  </g>`
  }
  <g${isFullTile ? "" : ' clip-path="url(#ev-clip-tile)"'}>
    <g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(6)})">
      <rect x="100" y="100" width="824" height="824" fill="url(#ev-tile-sheen)"/>
      <g${visorTransform ? ` transform="${visorTransform}"` : ""}>
        <path d="${VISOR_OUTER_PATH}" fill="url(#ev-bezel)"/>
        <path d="${VISOR_INNER_PATH}" fill="url(#ev-visor)"/>
        <g clip-path="url(#ev-clip-visor)">
          <rect x="200" y="300" width="624" height="424" fill="url(#ev-ambient)"/>
          <g filter="url(#ev-eye-glow)">
            <path d="${LEFT_EYE_PATH}" fill="url(#ev-eye)" transform="rotate(-6 402 504)"/>
            <path d="${RIGHT_EYE_PATH}" fill="url(#ev-eye)" transform="rotate(6 622 504)"/>
          </g>
          <ellipse cx="512" cy="292" rx="344" ry="152" fill="url(#ev-glass-arc)"/>
          <path d="${VISOR_INNER_PATH}" fill="none" stroke="#000000" stroke-opacity="0.52" stroke-width="10" transform="translate(0 4)"/>
          <path d="${VISOR_INNER_PATH}" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="3.5"/>
        </g>
      </g>
    </g>
    ${isFullTile ? "" : `<path d="${tilePath}" fill="none" stroke="url(#ev-rim)" stroke-width="${isSidebar ? "16" : "6"}"/>`}
  </g>
</svg>
`;
}

/**
 * Icon Composer layer 1 (1024x1024 full macOS squircle interior):
 * Subtle satin ceramic-titanium lighting + CNC recessed aluminum bezel + glossy obsidian visor.
 */
function buildIconComposerVisorLayerSvg() {
  const scale = 1024 / 824;
  const tx = -100 * scale;
  const ty = -100 * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <clipPath id="ic-clip-visor"><path d="${VISOR_INNER_PATH}"/></clipPath>
    <linearGradient id="ic-plate" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#fcfcfa"/>
      <stop offset="56%" stop-color="#f2f1ed"/>
      <stop offset="100%" stop-color="#e3e2dc"/>
    </linearGradient>
    <radialGradient id="ic-sheen" cx="50%" cy="10%" r="64%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.90"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ic-bezel" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#b9b8b0"/>
      <stop offset="38%" stop-color="#d4d3cc"/>
      <stop offset="72%" stop-color="#eeede8"/>
      <stop offset="100%" stop-color="#ffffff"/>
    </linearGradient>
    <linearGradient id="ic-visor" x1="20%" y1="0%" x2="80%" y2="100%">
      <stop offset="0%" stop-color="#1a2030"/>
      <stop offset="38%" stop-color="#0b0e16"/>
      <stop offset="100%" stop-color="#05070b"/>
    </linearGradient>
    <linearGradient id="ic-glass-arc" x1="35%" y1="0%" x2="65%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="52%" stop-color="#b8dcff" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="ic-ambient" cx="50%" cy="54%" r="48%">
      <stop offset="0%" stop-color="#32c8ff" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#05070b" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="0" y="0" width="1024" height="1024" fill="url(#ic-plate)"/>
  <g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(6)})">
    <rect x="100" y="100" width="824" height="824" fill="url(#ic-sheen)"/>
    <path d="${VISOR_OUTER_PATH}" fill="url(#ic-bezel)"/>
    <path d="${VISOR_INNER_PATH}" fill="url(#ic-visor)"/>
    <g clip-path="url(#ic-clip-visor)">
      <rect x="200" y="300" width="624" height="424" fill="url(#ic-ambient)"/>
      <ellipse cx="512" cy="292" rx="344" ry="152" fill="url(#ic-glass-arc)"/>
      <path d="${VISOR_INNER_PATH}" fill="none" stroke="#000000" stroke-opacity="0.52" stroke-width="10" transform="translate(0 4)"/>
      <path d="${VISOR_INNER_PATH}" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="3.5"/>
    </g>
  </g>
</svg>
`;
}

/**
 * Icon Composer layer 2 (1024x1024 transparent RGBA):
 * Serene glowing ice-cyan eyes floating inside the dark obsidian visor.
 */
function buildIconComposerEyesLayerSvg() {
  const scale = 1024 / 824;
  const tx = -100 * scale;
  const ty = -100 * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <filter id="ic-eye-glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="16" result="gb"/>
      <feFlood flood-color="#2ec8ff" flood-opacity="0.80" result="gc"/>
      <feComposite in="gc" in2="gb" operator="in" result="glow"/>
      <feMerge>
        <feMergeNode in="glow"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <linearGradient id="ic-eye" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#f2ffff"/>
      <stop offset="36%" stop-color="#7ceaff"/>
      <stop offset="100%" stop-color="#1eaaff"/>
    </linearGradient>
  </defs>
  <g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(6)})">
    <g filter="url(#ic-eye-glow)">
      <path d="${LEFT_EYE_PATH}" fill="url(#ic-eye)" transform="rotate(-6 402 504)"/>
      <path d="${RIGHT_EYE_PATH}" fill="url(#ic-eye)" transform="rotate(6 622 504)"/>
    </g>
  </g>
</svg>
`;
}

function encodePngIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);

  let offset = 6 + frames.length * 16;
  const entries = [];
  const payloads = [];
  for (const { size, png } of frames) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    payloads.push(png);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...payloads]);
}

async function svgToPng(svg, size) {
  return sharp(Buffer.from(svg), { density: 144 })
    .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
}

async function main() {
  NodeFS.mkdirSync(ICON_ASSETS_DIR, { recursive: true });
  NodeFS.mkdirSync(WEB_PUBLIC_EVIE, { recursive: true });
  NodeFS.mkdirSync(WEB_WEFT_DIR, { recursive: true });

  // 1. Apple macOS Tahoe Icon Composer bundle (weft/assets/Evie.icon)
  const legacyDuckAsset = NodePath.join(ICON_ASSETS_DIR, "duck-head.png");
  if (NodeFS.existsSync(legacyDuckAsset)) NodeFS.rmSync(legacyDuckAsset);

  const visorLayerPng = await svgToPng(buildIconComposerVisorLayerSvg(), 1024);
  const eyesLayerPng = await svgToPng(buildIconComposerEyesLayerSvg(), 1024);
  NodeFS.writeFileSync(NodePath.join(ICON_ASSETS_DIR, "visor-housing.png"), visorLayerPng);
  NodeFS.writeFileSync(NodePath.join(ICON_ASSETS_DIR, "visor-eyes.png"), eyesLayerPng);

  const iconJson = {
    fill: {
      solid: "srgb:0.95294,0.94902,0.93333,1.00000",
    },
    groups: [
      {
        layers: [
          {
            glass: false,
            "image-name": "visor-eyes.png",
            name: "evie-visor-eyes",
          },
        ],
        shadow: {
          kind: "none",
          opacity: 0,
        },
        translucency: {
          enabled: false,
          value: 0.5,
        },
      },
      {
        layers: [
          {
            glass: false,
            "image-name": "visor-housing.png",
            name: "evie-visor-housing",
          },
        ],
        shadow: {
          kind: "neutral",
          opacity: 0.24,
        },
        translucency: {
          enabled: false,
          value: 0.5,
        },
      },
    ],
    "supported-platforms": {
      squares: "shared",
    },
  };
  NodeFS.writeFileSync(
    NodePath.join(ICON_BUNDLE, "icon.json"),
    `${JSON.stringify(iconJson, null, 2)}\n`,
    "utf8",
  );

  // 2. macOS 1024px flat fallback (used for .icns, Linux icons, Finder fallback)
  const macosSvg = buildMasterSvg({ mode: "macos", small: false });
  const macos1024Png = await svgToPng(macosSvg, 1024);
  NodeFS.writeFileSync(NodePath.join(ASSETS_DIR, "evie-macos-1024.png"), macos1024Png);

  // 3. Canonical pure-vector SVG mark in weft/assets/
  const sidebarSvg = buildMasterSvg({ mode: "sidebar", small: true });
  const standardWebSvg = buildMasterSvg({ mode: "sidebar", small: false });
  NodeFS.writeFileSync(NodePath.join(ASSETS_DIR, "evie-mark.svg"), standardWebSvg, "utf8");

  // 4. Web public / PWA / Apple-touch / Favicon icons
  const fullTileSvg = buildMasterSvg({ mode: "full-tile", small: false });
  for (const sz of [512, 192, 180]) {
    const png = await svgToPng(fullTileSvg, sz);
    NodeFS.writeFileSync(NodePath.join(WEB_PUBLIC_EVIE, `icon-${sz}.png`), png);
  }
  const smallTileSvg = buildMasterSvg({ mode: "sidebar", small: true });
  const png32 = await svgToPng(smallTileSvg, 32);
  NodeFS.writeFileSync(NodePath.join(WEB_PUBLIC_EVIE, "icon-32.png"), png32);

  const icoFrames = await Promise.all(
    [16, 32, 48].map(async (size) => ({ size, png: await svgToPng(smallTileSvg, size) })),
  );
  NodeFS.writeFileSync(NodePath.join(WEB_PUBLIC_EVIE, "favicon.ico"), encodePngIco(icoFrames));

  // 5. Runtime Web pure-vector marks in apps/web/src/weft/
  NodeFS.writeFileSync(NodePath.join(WEB_WEFT_DIR, "evie-sidebar-mark.svg"), sidebarSvg, "utf8");
  NodeFS.writeFileSync(NodePath.join(WEB_WEFT_DIR, "evie-mark.svg"), standardWebSvg, "utf8");

  console.log("✓ Built Evie Visor icons & pure-SVG web marks:");
  for (const p of [
    NodePath.join(ICON_ASSETS_DIR, "visor-housing.png"),
    NodePath.join(ICON_ASSETS_DIR, "visor-eyes.png"),
    NodePath.join(ASSETS_DIR, "evie-macos-1024.png"),
    NodePath.join(ASSETS_DIR, "evie-mark.svg"),
    NodePath.join(WEB_PUBLIC_EVIE, "favicon.ico"),
    NodePath.join(WEB_PUBLIC_EVIE, "icon-512.png"),
    NodePath.join(WEB_PUBLIC_EVIE, "icon-32.png"),
    NodePath.join(WEB_WEFT_DIR, "evie-sidebar-mark.svg"),
    NodePath.join(WEB_WEFT_DIR, "evie-mark.svg"),
  ]) {
    console.log(
      `  ${NodePath.relative(REPO_ROOT, p)} (${NodeFS.statSync(p).size.toLocaleString()} bytes)`,
    );
  }
}

await main();
