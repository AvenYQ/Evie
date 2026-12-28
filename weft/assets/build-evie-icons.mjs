#!/usr/bin/env node
// Generates Evie Dot-Matrix Visor icons, Apple Icon Composer bundle, and pure-SVG web marks.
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

/**
 * Enlarged concentric dot-matrix visor inside the 824x824 white ceramic chassis.
 * Outer housing: 680x656 centered at (512, 512) -> balanced concentric white frame & razor-slim dark metallic bezel.
 */
const VISOR_OUTER_PATH =
  "M358,184 L666,184 C798,184 852,238 852,370 L852,654 C852,786 798,840 666,840 L358,840 C226,840 172,786 172,654 L172,370 C172,238 226,184 358,184 Z";
const VISOR_BEVEL_INNER_PATH =
  "M362,197 L662,197 C786,197 839,250 839,374 L839,650 C839,774 786,827 662,827 L362,827 C238,827 185,774 185,650 L185,374 C185,250 238,197 362,197 Z";
const VISOR_SCREEN_PATH =
  "M366,204 L658,204 C778,204 832,256 832,378 L832,646 C832,768 778,820 658,820 L366,820 C246,820 192,768 192,646 L192,378 C192,256 246,204 366,204 Z";

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mixHex(hexA, hexB, t) {
  const k = clamp01(t);
  const a = [
    Number.parseInt(hexA.slice(1, 3), 16),
    Number.parseInt(hexA.slice(3, 5), 16),
    Number.parseInt(hexA.slice(5, 7), 16),
  ];
  const b = [
    Number.parseInt(hexB.slice(1, 3), 16),
    Number.parseInt(hexB.slice(3, 5), 16),
    Number.parseInt(hexB.slice(5, 7), 16),
  ];
  const r = Math.round(lerp(a[0], b[0], k));
  const g = Math.round(lerp(a[1], b[1], k));
  const bl = Math.round(lerp(a[2], b[2], k));
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${bl.toString(16).padStart(2, "0")}`;
}

/** Signed distance to a vertical rounded capsule centered at (cx, cy). */
function sdCapsule(px, py, cx, cy, halfW, halfH) {
  const dx = Math.abs(px - cx);
  const dy = Math.max(0, Math.abs(py - cy) - Math.max(0, halfH - halfW));
  return Math.hypot(dx, dy) - halfW;
}

/** Signed distance approximation for the inner screen squircle so peripheral dots fade softly. */
function screenEdgeMask(px, py) {
  const nx = Math.abs(px - 512) / 314;
  const ny = Math.abs(py - 512) / 302;
  // Superellipse p=3.6 closely matches the continuous squircle bezel.
  const d = (nx ** 3.6 + ny ** 3.6) ** (1 / 3.6);
  return clamp01((1.0 - d) / 0.13);
}

/**
 * Generates discrete LED matrix layers aligned to the exact same diode grid:
 * - `unlitSvg`: subtle recessed dark slate-blue unlit LED dots across the visor
 * - `litSvg`: glowing ice-white-to-cobalt LED eyes + soft adjacent diode spillover
 *   (At tiny favicon/sidebar sizes, smoothly merges lit dots into crisp luminous capsules to avoid moire.)
 */
function buildDotMatrixLayers({ small = false }) {
  const pitch = 22;
  const unlitRadius = 5.9;
  const litRadius = 7.2;

  // Snap eye centers onto exact grid columns (512 ± 4.5 * pitch) so left & right LED patterns are 100% mirror-symmetric.
  const leftCx = 512 - 4.5 * pitch;
  const rightCx = 512 + 4.5 * pitch;
  const eyeCy = 512;
  const eyeHalfW = small ? 58 : 48;
  const eyeHalfH = small ? 132 : 114;

  if (small) {
    const capsuleW = eyeHalfW * 2;
    const capsuleH = eyeHalfH * 2;
    const rx = eyeHalfW;
    return {
      unlitSvg: "",
      litSvg: [
        `<rect x="${(leftCx - eyeHalfW).toFixed(1)}" y="${(eyeCy - eyeHalfH).toFixed(1)}" width="${capsuleW}" height="${capsuleH}" rx="${rx}" fill="#d8eeff"/>`,
        `<rect x="${(rightCx - eyeHalfW).toFixed(1)}" y="${(eyeCy - eyeHalfH).toFixed(1)}" width="${capsuleW}" height="${capsuleH}" rx="${rx}" fill="#d8eeff"/>`,
      ].join(""),
      leftCx,
      rightCx,
      eyeCy,
      eyeHalfW,
      eyeHalfH,
    };
  }

  const colsHalf = Math.ceil(320 / pitch);
  const rowsHalf = Math.ceil(308 / pitch);

  const unlitDots = [];
  const haloDots = [];
  const coreDots = [];

  // Offset column grid by 0.5*pitch around 512 so an even number of columns straddles the centerline symmetrically.
  for (let r = -rowsHalf; r <= rowsHalf; r++) {
    const py = 512 + r * pitch;
    for (let c = -colsHalf; c < colsHalf; c++) {
      const px = 512 + (c + 0.5) * pitch;
      const mask = screenEdgeMask(px, py);
      if (mask <= 0.02) continue;

      const dLeft = sdCapsule(px, py, leftCx, eyeCy, eyeHalfW, eyeHalfH);
      const dRight = sdCapsule(px, py, rightCx, eyeCy, eyeHalfW, eyeHalfH);
      const dist = Math.min(dLeft, dRight);

      // Every visible cell on the panel has a physical recessed LED diode.
      const centerVignette = clamp01(1 - Math.hypot((px - 512) / 420, (py - 512) / 400) * 0.44);
      const unlitOpacity = (0.17 * centerVignette * mask).toFixed(3);
      unlitDots.push(
        `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${unlitRadius.toFixed(1)}" fill="#5a7db8" fill-opacity="${unlitOpacity}"/>`,
      );

      if (dist <= 3.0) {
        // Core lit LED pixel: bright ice-white center transitioning smoothly to electric sky-blue edge.
        const depth = clamp01(-dist / (eyeHalfW * 0.76));
        const fill = mixHex("#6cb0ff", "#f5faff", depth ** 0.7);
        const radius = lerp(litRadius * 0.9, litRadius * 1.04, depth);
        coreDots.push(
          `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${radius.toFixed(1)}" fill="${fill}"/>`,
        );
      } else if (dist < pitch * 1.85) {
        // Optical bleed illuminating the neighboring dark diodes right outside the eye boundary.
        const bleed = clamp01(1 - (dist - 3.0) / (pitch * 1.85)) ** 1.75;
        const opacity = (bleed * 0.48 * mask).toFixed(3);
        if (Number(opacity) >= 0.03) {
          haloDots.push(
            `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${(unlitRadius * 1.04).toFixed(1)}" fill="#4b90ff" fill-opacity="${opacity}"/>`,
          );
        }
      }
    }
  }

  return {
    unlitSvg: unlitDots.join(""),
    litSvg: `${haloDots.join("")}${coreDots.join("")}`,
    leftCx,
    rightCx,
    eyeCy,
    eyeHalfW,
    eyeHalfH,
  };
}

/**
 * Pure SVG 1.1 Evie Dot-Matrix Visor renderer (zero SVG2 feDropShadow dependency so sharp/librsvg,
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

  const matrix = buildDotMatrixLayers({ small });
  const eyeGlowStd = small ? 18 : 24;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <clipPath id="ev-clip-tile"><path d="${tilePath}"/></clipPath>
    <clipPath id="ev-clip-screen"><path d="${VISOR_SCREEN_PATH}"/></clipPath>
    ${
      isMacos
        ? `<filter id="ev-tile-shadow" x="-14%" y="-10%" width="128%" height="132%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="20" result="b1"/>
      <feOffset in="b1" dx="0" dy="20" result="o1"/>
      <feFlood flood-color="#0a0e18" flood-opacity="0.20" result="c1"/>
      <feComposite in="c1" in2="o1" operator="in" result="s1"/>
      <feGaussianBlur in="SourceAlpha" stdDeviation="6" result="b2"/>
      <feOffset in="b2" dx="0" dy="4" result="o2"/>
      <feFlood flood-color="#0a0e18" flood-opacity="0.12" result="c2"/>
      <feComposite in="c2" in2="o2" operator="in" result="s2"/>
      <feMerge>
        <feMergeNode in="s1"/>
        <feMergeNode in="s2"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>`
        : ""
    }
    <filter id="ev-matrix-bloom" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="${eyeGlowStd}" result="gb"/>
      <feFlood flood-color="#4b92ff" flood-opacity="${small ? "0.92" : "0.78"}" result="gc"/>
      <feComposite in="gc" in2="gb" operator="in" result="glow"/>
      <feMerge>
        <feMergeNode in="glow"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <linearGradient id="ev-tile-bg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="60%" stop-color="#f7f7f5"/>
      <stop offset="100%" stop-color="#ecebe6"/>
    </linearGradient>
    <radialGradient id="ev-tile-sheen" cx="50%" cy="6%" r="62%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ev-housing-bezel" x1="25%" y1="0%" x2="75%" y2="100%">
      <stop offset="0%" stop-color="#617599"/>
      <stop offset="16%" stop-color="#2c374d"/>
      <stop offset="52%" stop-color="#141a27"/>
      <stop offset="86%" stop-color="#263146"/>
      <stop offset="100%" stop-color="#4e6080"/>
    </linearGradient>
    <linearGradient id="ev-housing-inner-rim" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#070a12"/>
      <stop offset="50%" stop-color="#111827"/>
      <stop offset="100%" stop-color="#060910"/>
    </linearGradient>
    <radialGradient id="ev-screen-bg" cx="50%" cy="48%" r="64%">
      <stop offset="0%" stop-color="#172338"/>
      <stop offset="58%" stop-color="#0d1423"/>
      <stop offset="100%" stop-color="#060911"/>
    </radialGradient>
    <radialGradient id="ev-eye-ambient-l" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#5ea6ff" stop-opacity="0.34"/>
      <stop offset="55%" stop-color="#3c82f6" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#060911" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="ev-eye-ambient-r" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#5ea6ff" stop-opacity="0.34"/>
      <stop offset="55%" stop-color="#3c82f6" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#060911" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ev-rim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
      <stop offset="50%" stop-color="#0f172a" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#0f172a" stop-opacity="${isSidebar ? "0.20" : "0.14"}"/>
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
      <g>
        <!-- Subtle recessed drop shadow under dark matrix casing on the white ceramic tile -->
        <path d="${VISOR_OUTER_PATH}" fill="#0a0f1d" fill-opacity="0.18" transform="translate(0 10)"/>
        <!-- Precision machined dark slate-indigo metallic bezel -->
        <path d="${VISOR_OUTER_PATH}" fill="url(#ev-housing-bezel)"/>
        <path d="${VISOR_BEVEL_INNER_PATH}" fill="url(#ev-housing-inner-rim)"/>
        <path d="${VISOR_SCREEN_PATH}" fill="url(#ev-screen-bg)"/>
        <g clip-path="url(#ev-clip-screen)">
          <!-- Soft per-eye LED bloom aura -->
          <ellipse cx="${matrix.leftCx}" cy="${matrix.eyeCy}" rx="${matrix.eyeHalfW * 2.4}" ry="${matrix.eyeHalfH * 1.55}" fill="url(#ev-eye-ambient-l)"/>
          <ellipse cx="${matrix.rightCx}" cy="${matrix.eyeCy}" rx="${matrix.eyeHalfW * 2.4}" ry="${matrix.eyeHalfH * 1.55}" fill="url(#ev-eye-ambient-r)"/>
          <!-- Full-panel recessed unlit LED dot matrix -->
          <g>${matrix.unlitSvg}</g>
          <!-- Glowing discrete LED dot-matrix eyes -->
          <g filter="url(#ev-matrix-bloom)">${matrix.litSvg}</g>
          <!-- Crisp inner optical depth bevel -->
          <path d="${VISOR_SCREEN_PATH}" fill="none" stroke="#000000" stroke-opacity="0.62" stroke-width="10" transform="translate(0 3)"/>
          <path d="${VISOR_SCREEN_PATH}" fill="none" stroke="#8fb3e8" stroke-opacity="0.16" stroke-width="3"/>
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
 * White ceramic plate + enlarged dark machined metallic bezel + unlit LED dot matrix screen.
 */
function buildIconComposerVisorLayerSvg() {
  const scale = 1024 / 824;
  const tx = -100 * scale;
  const ty = -100 * scale;
  const matrix = buildDotMatrixLayers({ small: false });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <clipPath id="ic-clip-screen"><path d="${VISOR_SCREEN_PATH}"/></clipPath>
    <linearGradient id="ic-plate" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="60%" stop-color="#f7f7f5"/>
      <stop offset="100%" stop-color="#ecebe6"/>
    </linearGradient>
    <radialGradient id="ic-sheen" cx="50%" cy="6%" r="62%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ic-housing-bezel" x1="25%" y1="0%" x2="75%" y2="100%">
      <stop offset="0%" stop-color="#617599"/>
      <stop offset="16%" stop-color="#2c374d"/>
      <stop offset="52%" stop-color="#141a27"/>
      <stop offset="86%" stop-color="#263146"/>
      <stop offset="100%" stop-color="#4e6080"/>
    </linearGradient>
    <linearGradient id="ic-housing-inner-rim" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#070a12"/>
      <stop offset="50%" stop-color="#111827"/>
      <stop offset="100%" stop-color="#060910"/>
    </linearGradient>
    <radialGradient id="ic-screen-bg" cx="50%" cy="48%" r="64%">
      <stop offset="0%" stop-color="#172338"/>
      <stop offset="58%" stop-color="#0d1423"/>
      <stop offset="100%" stop-color="#060911"/>
    </radialGradient>
  </defs>
  <rect x="0" y="0" width="1024" height="1024" fill="url(#ic-plate)"/>
  <g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(6)})">
    <rect x="100" y="100" width="824" height="824" fill="url(#ic-sheen)"/>
    <path d="${VISOR_OUTER_PATH}" fill="#0a0f1d" fill-opacity="0.18" transform="translate(0 10)"/>
    <path d="${VISOR_OUTER_PATH}" fill="url(#ic-housing-bezel)"/>
    <path d="${VISOR_BEVEL_INNER_PATH}" fill="url(#ic-housing-inner-rim)"/>
    <path d="${VISOR_SCREEN_PATH}" fill="url(#ic-screen-bg)"/>
    <g clip-path="url(#ic-clip-screen)">
      <g>${matrix.unlitSvg}</g>
      <path d="${VISOR_SCREEN_PATH}" fill="none" stroke="#000000" stroke-opacity="0.62" stroke-width="10" transform="translate(0 3)"/>
      <path d="${VISOR_SCREEN_PATH}" fill="none" stroke="#8fb3e8" stroke-opacity="0.16" stroke-width="3"/>
    </g>
  </g>
</svg>
`;
}

/**
 * Icon Composer layer 2 (1024x1024 transparent RGBA):
 * Luminous ice-white to sky-cobalt LED dot-matrix eyes floating above the recessed screen.
 */
function buildIconComposerEyesLayerSvg() {
  const scale = 1024 / 824;
  const tx = -100 * scale;
  const ty = -100 * scale;
  const matrix = buildDotMatrixLayers({ small: false });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <filter id="ic-eye-glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="24" result="gb"/>
      <feFlood flood-color="#4b92ff" flood-opacity="0.80" result="gc"/>
      <feComposite in="gc" in2="gb" operator="in" result="glow"/>
      <feMerge>
        <feMergeNode in="glow"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <radialGradient id="ic-eye-ambient" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#5ea6ff" stop-opacity="0.34"/>
      <stop offset="55%" stop-color="#3c82f6" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#060911" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(6)})">
    <ellipse cx="${matrix.leftCx}" cy="${matrix.eyeCy}" rx="${matrix.eyeHalfW * 2.4}" ry="${matrix.eyeHalfH * 1.55}" fill="url(#ic-eye-ambient)"/>
    <ellipse cx="${matrix.rightCx}" cy="${matrix.eyeCy}" rx="${matrix.eyeHalfW * 2.4}" ry="${matrix.eyeHalfH * 1.55}" fill="url(#ic-eye-ambient)"/>
    <g filter="url(#ic-eye-glow)">${matrix.litSvg}</g>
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

  // 1. Apple macOS Icon Composer bundle (weft/assets/Evie.icon)
  const visorLayerPng = await svgToPng(buildIconComposerVisorLayerSvg(), 1024);
  const eyesLayerPng = await svgToPng(buildIconComposerEyesLayerSvg(), 1024);
  NodeFS.writeFileSync(NodePath.join(ICON_ASSETS_DIR, "visor-housing.png"), visorLayerPng);
  NodeFS.writeFileSync(NodePath.join(ICON_ASSETS_DIR, "visor-eyes.png"), eyesLayerPng);

  const iconJson = {
    fill: {
      solid: "srgb:0.97255,0.97255,0.96471,1.00000",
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
          opacity: 0.22,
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

  // 4. Web public / PWA / Apple-touch / Favicon / Boot Splash icons
  NodeFS.writeFileSync(NodePath.join(WEB_PUBLIC_EVIE, "evie-mark.svg"), standardWebSvg, "utf8");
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

  console.log("✓ Built Evie Dot-Matrix Visor icons & pure-SVG web marks:");
  for (const p of [
    NodePath.join(ICON_ASSETS_DIR, "visor-housing.png"),
    NodePath.join(ICON_ASSETS_DIR, "visor-eyes.png"),
    NodePath.join(ASSETS_DIR, "evie-macos-1024.png"),
    NodePath.join(ASSETS_DIR, "evie-mark.svg"),
    NodePath.join(WEB_PUBLIC_EVIE, "evie-mark.svg"),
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
