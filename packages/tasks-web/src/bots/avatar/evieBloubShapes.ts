import { defineShape, type CustomShape } from "@meowsora/bloub-core";
import type { EviePlushFeatureKind, EviePlushPatternId } from "./eviePlushMaterial.ts";

const RADIAL_SAMPLES = 512;
const TAU = Math.PI * 2;
/** Matches `@meowsora/bloub-core` EYE_CLEARANCE / DESIGN_RADIUS (20.2 / 100). */
const DEFAULT_EYE_CLEARANCE = 0.202;

type Sdf2D = (x: number, y: number) => number;

function smin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

function sdCircle(x: number, y: number, cx: number, cy: number, r: number): number {
  return Math.hypot(x - cx, y - cy) - r;
}

function sdEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  const px = (x - cx) / rx;
  const py = (y - cy) / ry;
  const k0 = Math.hypot(px, py);
  if (k0 < 1e-6) return -Math.min(rx, ry);
  const k1 = Math.hypot(px / rx, py / ry);
  return (k0 * (k0 - 1)) / k1;
}

function sdRotatedEllipse(
  x: number,
  y: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  angleDeg: number,
): number {
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = x - cx;
  const dy = y - cy;
  return sdEllipse(dx * c + dy * s, -dx * s + dy * c, 0, 0, rx, ry);
}

function sdRoundedBox(
  x: number,
  y: number,
  cx: number,
  cy: number,
  hx: number,
  hy: number,
  r: number,
): number {
  const qx = Math.abs(x - cx) - (hx - r);
  const qy = Math.abs(y - cy) - (hy - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/** Exact Euclidean signed distance to an uneven-radius rounded cone / tapered capsule. */
function sdTaperedCapsule(
  x: number,
  y: number,
  ax: number,
  ay: number,
  ra: number,
  bx: number,
  by: number,
  rb: number,
): number {
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.hypot(bax, bay);
  if (h < 1e-6 || Math.abs(ra - rb) >= h - 1e-5) {
    return Math.min(sdCircle(x, y, ax, ay, ra), sdCircle(x, y, bx, by, rb));
  }
  const ux = bax / h;
  const uy = bay / h;
  const pax = x - ax;
  const pay = y - ay;
  const along = pax * ux + pay * uy;
  const across = Math.abs(-pax * uy + pay * ux);
  const b = (ra - rb) / h;
  const a = Math.sqrt(Math.max(0, 1 - b * b));
  const proj = across * -b + along * a;
  if (proj < 0) return Math.hypot(across, along) - ra;
  if (proj > a * h) return Math.hypot(across, along - h) - rb;
  return across * a + along * b - ra;
}

/** Quadratic Bezier chain approximated by dense smooth capsules (curved tips, horns). */
function sdTaperedQuadBezier(
  x: number,
  y: number,
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  r0: number,
  r2: number,
  steps = 7,
): number {
  let d = Infinity;
  let prevX = p0x;
  let prevY = p0y;
  let prevR = r0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const nx = u * u * p0x + 2 * u * t * p1x + t * t * p2x;
    const ny = u * u * p0y + 2 * u * t * p1y + t * t * p2y;
    const nr = r0 + (r2 - r0) * t;
    const seg = sdTaperedCapsule(x, y, prevX, prevY, prevR, nx, ny, nr);
    if (seg < d) d = seg;
    prevX = nx;
    prevY = ny;
    prevR = nr;
  }
  return d;
}

export interface EviePlushStyleSpec {
  readonly pattern: EviePlushPatternId;
  readonly feature: EviePlushFeatureKind;
}

interface EvieBloubShapeBlueprint {
  readonly id: string;
  readonly name: string;
  readonly sdf: Sdf2D;
  readonly pattern: EviePlushPatternId;
  readonly feature: EviePlushFeatureKind;
  readonly faceY?: number;
  readonly travel?: readonly [number, number];
  readonly zoom?: number;
  readonly shiftY?: number;
  readonly targetRms?: number;
  readonly eyeClearance?: number;
  readonly smoothPasses?: number;
}

function samplePolarRadii(sdf: Sdf2D, targetRms: number, smoothPasses: number): Array<number> {
  const raw = new Array<number>(RADIAL_SAMPLES);
  const step = 0.01;
  const maxReach = 2.4;

  for (let i = 0; i < RADIAL_SAMPLES; i++) {
    const angle = (i / RADIAL_SAMPLES) * TAU;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    let lo = 0;
    let hi = step;
    while (hi < maxReach && sdf(dx * hi, dy * hi) <= 0) {
      lo = hi;
      hi += step;
    }

    for (let iter = 0; iter < 24; iter++) {
      const mid = 0.5 * (lo + hi);
      if (sdf(dx * mid, dy * mid) <= 0) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    raw[i] = 0.5 * (lo + hi);
  }

  let current = raw;
  for (let pass = 0; pass < smoothPasses; pass++) {
    const next = new Array<number>(RADIAL_SAMPLES);
    for (let i = 0; i < RADIAL_SAMPLES; i++) {
      const prev = current[(i - 1 + RADIAL_SAMPLES) % RADIAL_SAMPLES]!;
      const curr = current[i]!;
      const succ = current[(i + 1) % RADIAL_SAMPLES]!;
      next[i] = 0.25 * prev + 0.5 * curr + 0.25 * succ;
    }
    current = next;
  }

  let sumSq = 0;
  for (let i = 0; i < RADIAL_SAMPLES; i++) {
    const r = current[i]!;
    sumSq += r * r;
  }
  const rms = Math.sqrt(sumSq / RADIAL_SAMPLES);
  const scale = rms > 1e-6 ? targetRms / rms : 1;
  return current.map((r) => Math.round(r * scale * 10000) / 10000);
}

function computeSafeRadii(radii: ReadonlyArray<number>, clearance: number): Array<number> {
  const angles = new Float64Array(RADIAL_SAMPLES);
  const xs = new Float64Array(RADIAL_SAMPLES);
  const ys = new Float64Array(RADIAL_SAMPLES);
  for (let i = 0; i < RADIAL_SAMPLES; i++) {
    const a = (i / RADIAL_SAMPLES) * TAU;
    angles[i] = a;
    xs[i] = radii[i]! * Math.cos(a);
    ys[i] = radii[i]! * Math.sin(a);
  }

  const safe = new Array<number>(RADIAL_SAMPLES);
  const c2 = clearance * clearance;
  for (let i = 0; i < RADIAL_SAMPLES; i++) {
    const dx = Math.cos(angles[i]!);
    const dy = Math.sin(angles[i]!);
    let limit = radii[i]!;
    for (let j = 0; j < RADIAL_SAMPLES; j++) {
      const px = xs[j]!;
      const py = ys[j]!;
      const along = px * dx + py * dy;
      if (along <= 0) continue;
      const across = px * dy - py * dx;
      const a2 = across * across;
      if (a2 >= c2) continue;
      const candidate = along - Math.sqrt(c2 - a2);
      if (candidate < limit) limit = candidate;
    }
    safe[i] = Math.max(0, Math.round(limit * 10000) / 10000);
  }
  return safe;
}

const EVIE_BLOUB_BLUEPRINTS: ReadonlyArray<EvieBloubShapeBlueprint> = [
  {
    id: "puppy",
    name: "Puppy",
    pattern: "puppy",
    feature: "cocoa-nose",
    faceY: -0.04,
    travel: [0.56, 0.48],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Plump round marshmallow puppy head + soft pillowy drooping spaniel ears
      const head = sdEllipse(x, y, 0, 0.0, 0.88, 0.84);
      const ear = sdRotatedEllipse(ax, y, 0.82, 0.16, 0.3, 0.45, -14);
      return smin(head, ear, 0.16);
    },
  },
  {
    id: "shiba",
    name: "Shiba",
    pattern: "shiba",
    feature: "cocoa-nose",
    faceY: 0.02,
    travel: [0.58, 0.48],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Plump wide smiling-cheek Shiba mochi head with a full rounded forehead
      let d = sdEllipse(x, y, 0, 0.08, 0.98, 0.84);
      d = smin(d, sdEllipse(x, y, 0, -0.1, 0.86, 0.72), 0.26);
      // Compact, chunky, softly rounded Shiba ears perched naturally on upper corners
      const ear = sdTaperedCapsule(ax, y, 0.54, -0.44, 0.26, 0.76, -0.92, 0.13);
      return smin(d, ear, 0.15);
    },
  },
  {
    id: "duck",
    name: "Evie Duck",
    pattern: "duck",
    feature: "duck-bill",
    faceY: -0.05,
    travel: [0.56, 0.46],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Front-facing plump golden mochi Evie duckling (signature tangerine felt bill on front!)
      let d = sdEllipse(x, y, 0, 0.08, 0.94, 0.88);
      d = smin(d, sdCircle(x, y, 0, -0.12, 0.8), 0.3);
      // Cute playful baby-duck crown hair curl
      const tuft1 = sdRotatedEllipse(x, y, -0.06, -0.88, 0.16, 0.2, -24);
      const tuft2 = sdRotatedEllipse(x, y, 0.12, -0.84, 0.13, 0.15, 22);
      d = smin(d, smin(tuft1, tuft2, 0.08), 0.14);
      // Subtle cozy little duck wings hugging lower flanks
      const wing = sdRotatedEllipse(ax, y, 0.88, 0.28, 0.18, 0.28, -16);
      return smin(d, wing, 0.18);
    },
  },
  {
    id: "panda",
    name: "Panda",
    pattern: "panda",
    feature: "cocoa-nose",
    faceY: 0.02,
    travel: [0.6, 0.5],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Classic round plump marshmallow panda head + compact cute round bear ears
      const head = sdEllipse(x, y, 0, 0.08, 0.96, 0.84);
      const ear = sdCircle(ax, y, 0.68, -0.64, 0.3);
      return smin(head, ear, 0.14);
    },
  },
  {
    id: "fox",
    name: "Fox",
    pattern: "fox",
    feature: "cocoa-nose",
    faceY: 0.04,
    travel: [0.58, 0.48],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Soft heart-mochi plush fox head (plump fluffy cheeks + gentle tapered chin, ZERO starfish spikes!)
      let d = sdEllipse(x, y, 0, 0.08, 0.96, 0.82);
      d = smin(d, sdEllipse(x, y, 0, 0.28, 0.72, 0.58), 0.28);
      // Sleek, graceful, moderately tall fox ears with full rounded crown between them
      const ear = sdTaperedCapsule(ax, y, 0.5, -0.44, 0.26, 0.72, -1.0, 0.125);
      return smin(d, ear, 0.15);
    },
  },
  {
    id: "owl",
    name: "Owl",
    pattern: "owl",
    feature: "owl-beak",
    faceY: -0.04,
    travel: [0.58, 0.5],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Ultra-cozy plump snow-owl mochi oval + subtle petite feathered ear tufts
      let d = sdEllipse(x, y, 0, 0.06, 0.94, 0.88);
      const tuft = sdTaperedCapsule(ax, y, 0.58, -0.54, 0.22, 0.8, -0.82, 0.13);
      d = smin(d, tuft, 0.16);
      const wing = sdRotatedEllipse(ax, y, 0.86, 0.26, 0.18, 0.3, -12);
      return smin(d, wing, 0.2);
    },
  },
  {
    id: "whale",
    name: "Whale",
    pattern: "whale",
    feature: "none",
    faceY: -0.02,
    travel: [0.58, 0.5],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Front-facing adorable plump baby blue-whale cushion + cute stubby side fins + crown splash puff!
      let d = sdEllipse(x, y, 0, 0.08, 0.96, 0.84);
      const fin = sdRotatedEllipse(ax, y, 0.92, 0.28, 0.22, 0.16, 22);
      d = smin(d, fin, 0.16);
      const spoutL = sdRotatedEllipse(x, y, -0.16, -0.84, 0.14, 0.18, -28);
      const spoutR = sdRotatedEllipse(x, y, 0.16, -0.84, 0.14, 0.18, 28);
      return smin(d, smin(spoutL, spoutR, 0.1), 0.14);
    },
  },
  {
    id: "penguin",
    name: "Penguin",
    pattern: "penguin",
    feature: "small-beak",
    faceY: -0.08,
    travel: [0.56, 0.48],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Plump baby emperor penguin oval mochi + cute gentle tucked flipper wings
      let d = sdCircle(x, y, 0, -0.16, 0.78);
      d = smin(d, sdEllipse(x, y, 0, 0.2, 0.9, 0.74), 0.34);
      const flipper = sdRotatedEllipse(ax, y, 0.86, 0.18, 0.2, 0.32, -22);
      return smin(d, flipper, 0.18);
    },
  },
  {
    id: "dino",
    name: "Dino",
    pattern: "dino",
    feature: "none",
    faceY: 0.02,
    travel: [0.58, 0.5],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Front-facing adorable chubby plush baby dino mochi + 3 tiny cute crown crest nubs!
      let d = sdEllipse(x, y, 0, 0.1, 0.94, 0.84);
      const nubCenter = sdCircle(x, y, 0, -0.84, 0.17);
      const nubSide = sdCircle(ax, y, 0.38, -0.76, 0.16);
      d = smin(d, nubCenter, 0.12);
      d = smin(d, nubSide, 0.12);
      // Subtle cute rounded baby dino side cheeks/arms
      const arm = sdRotatedEllipse(ax, y, 0.88, 0.32, 0.16, 0.22, -16);
      return smin(d, arm, 0.18);
    },
  },
  {
    id: "jade-seal",
    name: "Jade Seal",
    pattern: "jade-seal",
    feature: "none",
    faceY: 0.22,
    travel: [0.58, 0.42],
    zoom: 0.99,
    eyeClearance: 0.185,
    sdf(x, y) {
      // Stately plush imperial square cushion seal pedestal + sculpted arched dragon-finial knob
      let d = sdRoundedBox(x, y, 0, 0.28, 0.92, 0.56, 0.24);
      d = smin(d, sdRoundedBox(x, y, 0, -0.16, 0.74, 0.18, 0.12), 0.12);
      const knob = sdEllipse(x, y, 0, -0.58, 0.44, 0.4);
      const crest = sdCircle(x, y, 0, -0.82, 0.21);
      return smin(d, smin(knob, crest, 0.16), 0.13);
    },
  },
  {
    id: "official-hat",
    name: "Official Hat",
    pattern: "official-hat",
    feature: "none",
    faceY: 0.2,
    travel: [0.54, 0.44],
    zoom: 0.99,
    eyeClearance: 0.185,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Iconic Ming Dynasty Wusha Cap: tall sculpted crown + symmetric rounded paddle wings
      let d = sdRoundedBox(x, y, 0, 0.26, 0.78, 0.6, 0.28);
      const crown = sdRoundedBox(x, y, 0, -0.46, 0.58, 0.5, 0.28);
      d = smin(d, crown, 0.16);
      const wing = sdTaperedCapsule(ax, y, 0.6, 0.0, 0.21, 1.04, -0.02, 0.2);
      return smin(d, wing, 0.13);
    },
  },

  {
    id: "cat",
    name: "Cat",
    pattern: "cat",
    feature: "pink-nose",
    faceY: 0.02,
    travel: [0.6, 0.5],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Super-round plump mochi kitten face with a full rounded crown + dainty cute kitty ears
      const head = sdEllipse(x, y, 0, 0.08, 0.94, 0.84);
      const ear = sdTaperedCapsule(ax, y, 0.5, -0.46, 0.25, 0.66, -0.94, 0.12);
      return smin(head, ear, 0.15);
    },
  },
  {
    id: "bunny",
    name: "Bunny",
    pattern: "bunny",
    feature: "pink-nose",
    faceY: 0.16,
    travel: [0.58, 0.46],
    zoom: 0.98,
    eyeClearance: 0.185,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Chubby round mochi bunny cheeks + sweet closer-together upright plush bunny ears
      const head = sdEllipse(x, y, 0, 0.2, 0.96, 0.8);
      const ear = sdTaperedCapsule(ax, y, 0.32, -0.34, 0.24, 0.44, -1.04, 0.185);
      return smin(head, ear, 0.16);
    },
  },
  {
    id: "sprout",
    name: "Sprout",
    pattern: "sprout",
    feature: "none",
    faceY: 0.14,
    travel: [0.58, 0.48],
    zoom: 0.99,
    eyeClearance: 0.185,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Round plush seed / bulb body + lush plump twin green sprout leaves on top
      const body = sdEllipse(x, y, 0, 0.16, 0.92, 0.78);
      const stem = sdCircle(x, y, 0, -0.48, 0.24);
      const leaf = sdRotatedEllipse(ax, y, 0.42, -0.74, 0.38, 0.22, -24);
      return smin(body, smin(stem, leaf, 0.12), 0.16);
    },
  },
  {
    id: "shield",
    name: "Shield",
    pattern: "shield",
    feature: "none",
    faceY: -0.06,
    travel: [0.58, 0.52],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      let d = sdRoundedBox(x, y, 0, -0.2, 0.88, 0.62, 0.28);
      d = smin(d, sdEllipse(x, y, 0, -0.58, 0.76, 0.36), 0.18);
      d = smin(d, sdEllipse(x, y, 0, 0.16, 0.82, 0.68), 0.22);
      d = smin(d, sdTaperedCapsule(x, y, 0, 0.16, 0.74, 0, 0.86, 0.26), 0.2);
      return smin(d, sdTaperedCapsule(ax, y, 0.64, -0.1, 0.26, 0.22, 0.74, 0.22), 0.2);
    },
  },
  {
    id: "brain",
    name: "Brain",
    pattern: "brain",
    feature: "none",
    faceY: 0.02,
    travel: [0.58, 0.52],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      let d = sdEllipse(x, y, 0, 0, 0.74, 0.7);
      d = smin(d, sdCircle(ax, y, 0.42, -0.46, 0.44), 0.14);
      d = smin(d, sdCircle(ax, y, 0.64, 0.02, 0.42), 0.14);
      d = smin(d, sdCircle(ax, y, 0.42, 0.46, 0.42), 0.14);
      d = smax(d, -sdCircle(x, y, 0, -0.94, 0.2), 0.11);
      return smax(d, -sdCircle(x, y, 0, 0.94, 0.2), 0.11);
    },
  },
  {
    id: "rocket",
    name: "Rocket",
    pattern: "rocket",
    feature: "none",
    faceY: -0.06,
    travel: [0.54, 0.48],
    zoom: 0.99,
    eyeClearance: 0.185,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Chubby cute retro space-capsule rocket + compact cozy side fins + flame puff
      let d = sdEllipse(x, y, 0, -0.04, 0.74, 0.84);
      d = smin(d, sdTaperedCapsule(x, y, 0, -0.34, 0.6, 0, -0.94, 0.22), 0.22);
      const fin = sdTaperedCapsule(ax, y, 0.56, 0.34, 0.22, 0.94, 0.66, 0.16);
      d = smin(d, fin, 0.15);
      return smin(d, sdEllipse(x, y, 0, 0.82, 0.32, 0.24), 0.16);
    },
  },
  {
    id: "lightbulb",
    name: "Lightbulb",
    pattern: "lightbulb",
    feature: "none",
    faceY: -0.14,
    travel: [0.58, 0.5],
    zoom: 0.99,
    sdf(x, y) {
      let d = sdCircle(x, y, 0, -0.18, 0.86);
      d = smin(d, sdTaperedCapsule(x, y, 0, 0.12, 0.64, 0, 0.72, 0.4), 0.2);
      return smin(d, sdRoundedBox(x, y, 0, 0.78, 0.46, 0.22, 0.15), 0.14);
    },
  },
  {
    id: "mug",
    name: "Mug",
    pattern: "mug",
    feature: "none",
    faceY: 0.06,
    travel: [0.54, 0.48],
    zoom: 0.99,
    sdf(x, y) {
      let d = sdRoundedBox(x, y, -0.08, 0.08, 0.78, 0.82, 0.28);
      d = smin(d, sdEllipse(x, y, -0.08, -0.64, 0.68, 0.24), 0.16);
      return smin(d, sdRotatedEllipse(x, y, 0.78, 0.1, 0.34, 0.44, 0), 0.14);
    },
  },
  {
    id: "magnifier",
    name: "Magnifier",
    pattern: "magnifier",
    feature: "none",
    faceY: -0.08,
    travel: [0.58, 0.52],
    zoom: 0.99,
    sdf(x, y) {
      const lens = sdCircle(x, y, -0.08, -0.08, 0.88);
      const handle = sdTaperedCapsule(x, y, 0.36, 0.36, 0.3, 0.78, 0.78, 0.23);
      return smin(lens, handle, 0.16);
    },
  },
  {
    id: "book",
    name: "Book",
    pattern: "book",
    feature: "none",
    faceY: 0.02,
    travel: [0.58, 0.52],
    zoom: 0.99,
    sdf(x, y) {
      const ax = Math.abs(x);
      let d = sdRoundedBox(x, y, 0, 0.04, 0.94, 0.78, 0.26);
      d = smin(d, sdRotatedEllipse(ax, y, 0.48, -0.62, 0.46, 0.26, -10), 0.16);
      d = smin(d, sdRotatedEllipse(ax, y, 0.48, 0.68, 0.46, 0.24, 8), 0.16);
      d = smax(d, -sdCircle(x, y, 0, -0.96, 0.2), 0.12);
      return smax(d, -sdCircle(x, y, 0, 0.96, 0.18), 0.12);
    },
  },
  {
    id: "egg",
    name: "Egg",
    pattern: "egg",
    feature: "none",
    faceY: 0.08,
    travel: [0.6, 0.54],
    zoom: 0.99,
    sdf(x, y) {
      return smin(sdCircle(x, y, 0, -0.26, 0.7), sdEllipse(x, y, 0, 0.22, 0.86, 0.76), 0.34);
    },
  },
  {
    id: "bull",
    name: "Bull",
    pattern: "bull",
    feature: "bull-snout",
    faceY: 0.02,
    travel: [0.58, 0.48],
    zoom: 0.99,
    eyeClearance: 0.185,
    sdf(x, y) {
      const ax = Math.abs(x);
      // Cute plump baby calf / Highland bull mochi head + compact curved warm-ivory baby horns!
      const head = sdEllipse(x, y, 0, 0.1, 0.94, 0.82);
      const horn = sdTaperedCapsule(ax, y, 0.52, -0.4, 0.24, 0.86, -0.82, 0.155);
      return smin(head, horn, 0.16);
    },
  },
  {
    id: "camera",
    name: "Camera",
    pattern: "camera",
    feature: "none",
    faceY: 0.1,
    travel: [0.6, 0.48],
    zoom: 0.99,
    sdf(x, y) {
      let d = sdRoundedBox(x, y, 0, 0.14, 0.96, 0.68, 0.28);
      d = smin(d, sdRoundedBox(x, y, 0, -0.56, 0.42, 0.28, 0.17), 0.15);
      return smin(d, sdCircle(x, y, 0.64, -0.52, 0.18), 0.14);
    },
  },
  {
    id: "palette",
    name: "Palette",
    pattern: "palette",
    feature: "none",
    faceY: 0.02,
    travel: [0.56, 0.52],
    zoom: 0.99,
    eyeClearance: 0.19,
    sdf(x, y) {
      let d = sdEllipse(x, y, -0.04, 0.02, 0.96, 0.88);
      d = smin(d, sdCircle(x, y, 0.46, -0.34, 0.5), 0.2);
      d = smin(d, sdCircle(x, y, 0.36, 0.5, 0.46), 0.2);
      return smax(d, -sdCircle(x, y, 0.96, 0.18, 0.32), 0.2);
    },
  },
  {
    id: "witch-hat",
    name: "Witch Hat",
    pattern: "witch-hat",
    feature: "none",
    faceY: 0.22,
    travel: [0.54, 0.42],
    zoom: 0.98,
    eyeClearance: 0.18,
    sdf(x, y) {
      let d = sdEllipse(x, y, 0, 0.42, 1.04, 0.38);
      d = smin(d, sdEllipse(x, y, 0, 0.18, 0.76, 0.52), 0.22);
      return smin(
        d,
        sdTaperedQuadBezier(x, y, 0, 0.08, -0.04, -0.5, 0.34, -0.96, 0.56, 0.16),
        0.18,
      );
    },
  },
];

const BLUEPRINTS_BY_ID = new Map<string, EvieBloubShapeBlueprint>(
  EVIE_BLOUB_BLUEPRINTS.map((entry) => [entry.id, entry] as const),
);

const SHAPE_CACHE = new Map<string, CustomShape>();

/** All custom Evie & curated classic shape IDs backed by Bloub's high-fidelity WebGL2 engine. */
export const EVIE_BLOUB_CUSTOM_SHAPE_IDS: ReadonlyArray<string> = EVIE_BLOUB_BLUEPRINTS.map(
  (entry) => entry.id,
);

export const EVIE_BLOUB_CUSTOM_SHAPE_SET: ReadonlySet<string> = new Set(
  EVIE_BLOUB_CUSTOM_SHAPE_IDS,
);

/** Returns the character's dual-tone plush pattern & stitched-felt feature config, if any. */
export function getEviePlushStyleSpec(iconId: string): EviePlushStyleSpec | null {
  const blueprint = BLUEPRINTS_BY_ID.get(iconId);
  if (!blueprint) return null;
  return { pattern: blueprint.pattern, feature: blueprint.feature };
}

/**
 * Returns the cached singleton Bloub `CustomShape` for an Evie Original or Curated Classic icon.
 * Stable object identity preserves Bloub's WeakMap profile cache and smooth 300ms shape morphing.
 */
export function getEvieBloubCustomShape(iconId: string): CustomShape | null {
  const cached = SHAPE_CACHE.get(iconId);
  if (cached) return cached;
  const blueprint = BLUEPRINTS_BY_ID.get(iconId);
  if (!blueprint) return null;

  const radii = samplePolarRadii(
    blueprint.sdf,
    blueprint.targetRms ?? 0.985,
    blueprint.smoothPasses ?? 2,
  );
  const safeRadii = computeSafeRadii(radii, blueprint.eyeClearance ?? DEFAULT_EYE_CLEARANCE);

  const shape = defineShape({
    name: blueprint.name,
    radii,
    safeRadii,
    faceY: blueprint.faceY ?? 0,
    travel: blueprint.travel ? [blueprint.travel[0], blueprint.travel[1]] : [0.58, 0.52],
    zoom: blueprint.zoom ?? 1,
    shiftY: blueprint.shiftY ?? 0,
  });
  SHAPE_CACHE.set(iconId, shape);
  return shape;
}

export interface EvieBloubShapeDiagnostics {
  readonly id: string;
  readonly originInside: boolean;
  readonly starShaped: boolean;
  readonly minR: number;
  readonly maxR: number;
  readonly rms: number;
  readonly maxRelSlope: number;
  readonly width: number;
  readonly height: number;
  readonly centerOffsetX: number;
}

/** Diagnostic geometry metrics for automated quality gates & visual sculpting iteration. */
export function inspectEvieBloubShape(iconId: string): EvieBloubShapeDiagnostics | null {
  const blueprint = BLUEPRINTS_BY_ID.get(iconId);
  const shape = getEvieBloubCustomShape(iconId);
  if (!blueprint || !shape) return null;

  const { radii } = shape;
  const originInside = blueprint.sdf(0, 0) < -0.1;

  // Verify strict star-shapedness along 128 rays: no re-entry after leaving the contour.
  let starShaped = originInside;
  if (starShaped) {
    for (let i = 0; i < 128; i++) {
      const a = (i / 128) * TAU;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      let left = false;
      for (let r = 0.02; r <= 2.2; r += 0.02) {
        const val = blueprint.sdf(dx * r, dy * r);
        if (!left && val > 0.01) {
          left = true;
        } else if (left && val < -0.025) {
          starShaped = false;
          break;
        }
      }
      if (!starShaped) break;
    }
  }

  const n = radii.length;
  const dth = TAU / n;
  let minR = Infinity;
  let maxR = 0;
  let sumSq = 0;
  let maxRelSlope = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const r = radii[i]!;
    const rPrev = radii[(i - 1 + n) % n]!;
    const rNext = radii[(i + 1) % n]!;
    const slope = Math.abs(rNext - rPrev) / (2 * dth);
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
    sumSq += r * r;
    const rel = slope / Math.max(r, 1e-4);
    if (rel > maxRelSlope) maxRelSlope = rel;
    const x = r * Math.cos(a);
    const y = r * Math.sin(a);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  return {
    id: iconId,
    originInside,
    starShaped,
    minR,
    maxR,
    rms: Math.sqrt(sumSq / n),
    maxRelSlope,
    width: maxX - minX,
    height: maxY - minY,
    centerOffsetX: 0.5 * (minX + maxX),
  };
}
