import {
  defineMaterial,
  type BodyInput,
  type ConfiguredMaterial,
} from "@meowsora/bloub-core/player";

/**
 * Evie Character Plush Material (MIT-adapted from `@meowsora/bloub-core` plush).
 * Runs inside Bloub's shared OffscreenCanvas WebGL2 device via `defineMaterial({ contact: true })`,
 * preserving Bloub's 41,000-fiber coat and 6-DOF spring fur brushing while adding per-fiber
 * dual-tone character zones and 3D gaze-tracked stitched-felt noses/beaks.
 */
export type EviePlushPatternId =
  | "none"
  | "puppy"
  | "shiba"
  | "duck"
  | "panda"
  | "fox"
  | "owl"
  | "whale"
  | "penguin"
  | "dino"
  | "jade-seal"
  | "official-hat"
  | "cat"
  | "bunny"
  | "sprout"
  | "shield"
  | "brain"
  | "rocket"
  | "lightbulb"
  | "mug"
  | "magnifier"
  | "book"
  | "egg"
  | "bull"
  | "camera"
  | "palette"
  | "witch-hat";

export type EviePlushFeatureKind =
  | "none"
  | "cocoa-nose"
  | "pink-nose"
  | "duck-bill"
  | "small-beak"
  | "owl-beak"
  | "bull-snout";

const PATTERN_CODE: Readonly<Record<EviePlushPatternId, number>> = {
  none: 0,
  puppy: 1,
  shiba: 2,
  duck: 3,
  panda: 4,
  fox: 5,
  owl: 6,
  whale: 7,
  penguin: 8,
  dino: 9,
  "jade-seal": 10,
  "official-hat": 11,
  cat: 12,
  bunny: 13,
  sprout: 14,
  shield: 15,
  brain: 16,
  rocket: 17,
  lightbulb: 18,
  mug: 19,
  magnifier: 20,
  book: 21,
  egg: 22,
  bull: 23,
  camera: 24,
  palette: 25,
  "witch-hat": 26,
};

const TAU = Math.PI * 2;
const RADIAL_SAMPLES = 512;
const MAX_PATH_POINTS = 80;
const VIEW_EXTENT = 305 / 100;
const COAT_SIZE = 832;
const COAT_EXTENT = 1.34;
const UNDERFUR_COUNT = 9664;
const PILE_COUNT = 20536;
const GUARD_COUNT = 10800;
const BAKED_SEGMENTS = 5;
const LIVE_SEGMENTS = 8;
const BAKED_WIDTH = 1.59;
const LIVE_WIDTH = 1.1;
const FULL_DETAIL = 880;
const DENSITY_POWER = 1.36;
const NAP_WIDTH = 0.45;
const WIDTH_POWER = 4;
const GUARD_WIDTH = 0.00185;
const MIN_DETAIL = 18;
const ATTRIBUTES = [2, 4, 4] as const;
const STRIDE = 10;

const FIELD_RESOLUTION = 52;
const FIELD_EXTENT = 1.6;
const COMB_RANGE = 0.23;
const DENT_RANGE = 1.36;
const BYTE_MAX = 255;
const FIELD_ZERO = 128;
const FIELD_SPAN = BYTE_MAX - FIELD_ZERO;

const EYE_PADDING = 0.08;
const BODY_SCALE = 0.905;
const FLOOR_CLEARANCE = 0.165;
const SHADOW_OPACITY = 0.43;
const MIN_RISE = 1e-6;
const SHORT_SIZE = 220;
const LONG_SIZE = 560;
const REFERENCE_WEIGHT = 0.9;
const MID_SIZE = Math.sqrt(SHORT_SIZE * LONG_SIZE);
const SIZE_SLOPE =
  (2 * Math.log(REFERENCE_WEIGHT / (1 - REFERENCE_WEIGHT))) / Math.log(LONG_SIZE / SHORT_SIZE);

function clamp(v: number, min = 0, max = 1): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function ease(value: number, from: number, to: number): number {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

function sizeWeight(size: number, midpoint: number, slope: number): number {
  return 1 / (1 + (size / midpoint) ** slope);
}

const COMB_SPRING = { stiffness: 156, damping: 17.5 };
const PRESS_SPRING = { stiffness: 545, damping: 26 };
const LAG_SPRING = { stiffness: 205, damping: 14 };
const MAX_TRAVEL = 0.21;
const MAX_SPEED = 2.9;
const MIN_STROKE = 1e-7;
const MAX_STROKE = 1.15;
const FIELD_TTL = 1.2;
const STROKE_STEP = 0.055;
const RELEASE_RATE = 7;
const STROKE_EPSILON = 0.001;
const FULL_SPEED = 4.4;
const STROKE_ACCELERATION = 49;
const STROKE_ATTENUATION = 1.88;
const STROKE_RADIUS_SQUARED = 0.27;
const STROKE_FALLOFF = 23;
const PRESS_FALLOFF = 10.8;
const SWEEP_GAIN = 1.25;
const DENT_GAIN = 0.9;
const SPREAD_GAIN = 6.4;
const OPACITY_GAIN = 5.6;
const PRESS_SPREAD = 0.63;
const ROLL_LEVER = 0.8;
const DRIFT_LIMIT = 0.38;
const DRIFT_EPSILON = 0.0001;
const INITIAL_STEP = 1 / 60;
const MAX_STEP = 2;
const NODE_STRIDE = 6;
const CELL = (2 * FIELD_EXTENT) / FIELD_RESOLUTION;
const CELL_COUNT = FIELD_RESOLUTION * FIELD_RESOLUTION;

interface BrushResult {
  readonly field: Uint8Array | null;
  readonly drift: readonly [number, number];
}

const IDLE_BRUSH: BrushResult = { field: null, drift: [0, 0] };

function solveSpring(params: { readonly stiffness: number; readonly damping: number }, dt: number) {
  const decay = params.damping / 2;
  const frequency = Math.sqrt(params.stiffness - decay * decay);
  const envelope = Math.exp(-decay * dt);
  const c = envelope * Math.cos(frequency * dt);
  const s = (envelope * Math.sin(frequency * dt)) / frequency;
  return { xx: c + decay * s, xv: s, vx: -params.stiffness * s, vv: c - decay * s };
}

function packByte(value: number): number {
  return clamp(Math.round(value * FIELD_SPAN) + FIELD_ZERO, 0, BYTE_MAX);
}

interface BrushLattice {
  readonly state: Float32Array;
  readonly field: Uint8Array;
}

function advanceLattice(
  lattice: BrushLattice,
  dt: number,
  x: number,
  y: number,
  dx: number,
  dy: number,
  force: number,
) {
  const { state, field } = lattice;
  const comb = solveSpring(COMB_SPRING, dt);
  const dent = solveSpring(PRESS_SPRING, dt);
  const distance = dx * dx + dy * dy;
  const length = Math.sqrt(distance);
  const speed = Math.min(1, length / (STROKE_EPSILON + dt * FULL_SPEED));
  const direction = (SWEEP_GAIN * speed) / Math.sqrt(STROKE_EPSILON ** 2 + distance);
  const strength = (STROKE_ACCELERATION * dt) / (1 + STROKE_ATTENUATION * length);

  for (let i = 0; i < CELL_COUNT; i++) {
    const px = ((i % FIELD_RESOLUTION) + 0.5) * CELL - FIELD_EXTENT - x;
    const py = (Math.floor(i / FIELD_RESOLUTION) + 0.5) * CELL - FIELD_EXTENT - y;
    const j = i * NODE_STRIDE;
    let vx = state[j + 3]!;
    let vy = state[j + 4]!;
    let vz = state[j + 5]!;

    if (distance > 0) {
      const t = clamp(-(px * dx + py * dy) / distance);
      const rx = px + t * dx;
      const ry = py + t * dy;
      const r2 = rx * rx + ry * ry;
      if (r2 < STROKE_RADIUS_SQUARED) {
        const influence = Math.exp(-r2 * STROKE_FALLOFF) * strength;
        vx += (dx * direction + rx * speed * SPREAD_GAIN) * influence;
        vy += (dy * direction + ry * speed * SPREAD_GAIN) * influence;
        vz += DENT_GAIN * influence * speed;
      }
    }

    const depth = force > 0 ? force * Math.exp(-(px * px + py * py) * PRESS_FALLOFF) : 0;
    const tx = PRESS_SPREAD * px * depth;
    const ty = PRESS_SPREAD * py * depth;
    const a = state[j]! - tx;
    const b = state[j + 1]! - ty;
    const z = state[j + 2]! - depth;
    const nextX = clamp(tx + a * comb.xx + vx * comb.xv, -MAX_TRAVEL, MAX_TRAVEL);
    const nextY = clamp(ty + b * comb.xx + vy * comb.xv, -MAX_TRAVEL, MAX_TRAVEL);
    const nextZ = depth + z * dent.xx + vz * dent.xv;

    state[j] = nextX;
    state[j + 1] = nextY;
    state[j + 2] = nextZ;
    state[j + 3] = clamp(a * comb.vx + vx * comb.vv, -MAX_SPEED, MAX_SPEED);
    state[j + 4] = clamp(b * comb.vx + vy * comb.vv, -MAX_SPEED, MAX_SPEED);
    state[j + 5] = z * dent.vx + vz * dent.vv;

    const k = i * 4;
    field[k] = packByte(nextX / COMB_RANGE);
    field[k + 1] = packByte(nextY / COMB_RANGE);
    field[k + 2] = packByte(nextZ / DENT_RANGE);
    field[k + 3] = Math.round(
      BYTE_MAX * clamp(Math.sqrt(nextX * nextX + nextY * nextY) * OPACITY_GAIN),
    );
  }
}

interface ContactPoint {
  readonly x: number;
  readonly y: number;
  readonly pressed: boolean;
}

type BrushSampler = (
  clock: number,
  still: boolean,
  contact: ContactPoint | null,
  scene: { readonly x: number; readonly y: number; readonly roll: number },
) => BrushResult;

function createSingleBrush(): BrushSampler {
  let lattice: BrushLattice | undefined;
  let previous: ContactPoint | null = null;
  let lastClock: number | undefined;
  let touched = -Infinity;
  let pressed = -Infinity;
  let goalX = 0;
  let goalY = 0;
  let vx = 0;
  let vy = 0;
  let frame: BrushResult = IDLE_BRUSH;

  function computeLag(
    scene: { readonly x: number; readonly y: number; readonly roll: number },
    dt: number,
  ): readonly [number, number] {
    const x = scene.x + scene.roll * ROLL_LEVER;
    const y = scene.y;
    const a = frame.drift[0] + (goalX - x);
    const b = frame.drift[1] + (goalY - y);
    goalX = x;
    goalY = y;
    if (!dt || !(a || b || vx || vy)) return IDLE_BRUSH.drift;
    const inertia = solveSpring(LAG_SPRING, dt);
    const dx = clamp(a * inertia.xx + vx * inertia.xv, -DRIFT_LIMIT, DRIFT_LIMIT);
    const dy = clamp(b * inertia.xx + vy * inertia.xv, -DRIFT_LIMIT, DRIFT_LIMIT);
    vx = a * inertia.vx + vx * inertia.vv;
    vy = b * inertia.vx + vy * inertia.vv;
    if (
      Math.abs(dx) + Math.abs(dy) + (Math.abs(vx) + Math.abs(vy)) / LAG_SPRING.damping <
      DRIFT_EPSILON
    ) {
      vx = 0;
      vy = 0;
      return IDLE_BRUSH.drift;
    }
    return [dx, dy];
  }

  return (clock, still, contact, scene) => {
    if (still) {
      previous = null;
      return frame;
    }
    if (clock === lastClock) return frame;
    const dt = lastClock === undefined ? INITIAL_STEP : Math.min(clock - lastClock, MAX_STEP);
    const drift = computeLag(scene, lastClock === undefined ? 0 : dt);
    lastClock = clock;

    const x = contact?.x ?? 0;
    const y = contact?.y ?? 0;
    const dx = contact && previous ? x - previous.x : 0;
    const dy = contact && previous ? y - previous.y : 0;
    const distance = dx * dx + dy * dy;
    const sweep = distance > MIN_STROKE && distance < MAX_STROKE;
    if (contact?.pressed) pressed = clock;
    previous = contact;

    const force = contact ? Math.max(0, 1 - (clock - pressed) * RELEASE_RATE) : 0;
    if (clock - touched >= FIELD_TTL) lattice = undefined;
    if (force || sweep) {
      touched = clock;
      lattice ??= {
        state: new Float32Array(CELL_COUNT * NODE_STRIDE),
        field: new Uint8Array(CELL_COUNT * 4),
      };
    }
    if (lattice) {
      advanceLattice(
        lattice,
        sweep ? Math.min(dt, STROKE_STEP) : dt,
        x,
        y,
        sweep ? dx : 0,
        sweep ? dy : 0,
        force,
      );
    }
    frame =
      lattice || drift !== IDLE_BRUSH.drift ? { field: lattice?.field ?? null, drift } : IDLE_BRUSH;
    return frame;
  };
}

const GROOM_LAYERS = {
  underfur: { seed: 562, length: 0.455, width: 1.38 },
  pile: { seed: 8955, length: 0.93, width: 1 },
  guard: { seed: 17348, length: 1.11, width: 0.76 },
} as const;

const FLYAWAY = { chance: 0.035, length: 1.34, width: 0.47 };
const ROOT_LOFT = 0.427;
const SHADE_GAIN = 0.49;
const GLINT_GAIN = 0.096;
const SPREAD = { regular: 0.55, stray: 1.28 };
const WAVE = { flow: 0.245, tuft: 0.14 };
const LOFT = { flow: 0.05, tuft: 0.11 };
const BEND = { tuft: 0.058, flow: 0.049, variation: 0.16 };
const RELIEF = { flow: 0.05, locks: 0.055, wisps: 0.024, loft: 0.38, variation: 0.333 };
const DEPTH_STEP = (Math.sqrt(5) - 1) / 2;

function createLcg(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function generateGroomRoots(count: number, layer: keyof typeof GROOM_LAYERS): Float32Array {
  const traits = GROOM_LAYERS[layer];
  const live = layer === "guard";
  const rand = createLcg(traits.seed);
  const output = new Float32Array(count * STRIDE);
  let offset = 0;
  for (let i = 0; i < count; i++) {
    const t = live ? ((i + 0.5) * DEPTH_STEP) % 1 : (i + rand()) / count;
    const depth = t * (live ? 0.235 + 0.765 * t : 0.46 + 0.54 * t);
    const z = Math.sqrt(depth);
    const r = Math.sqrt(1 - depth);
    const turn = 1 - rand();
    const angleOnDisk = turn * TAU;
    const x = Math.cos(angleOnDisk) * r;
    const y = Math.sin(angleOnDisk) * r;

    const m = x + 0.063 * Math.sin(3 * x - 4 * y) + 0.019 * Math.cos(15 * y + 6 * x);
    const n = -y + 0.054 * Math.cos(5 * x + y) + 0.018 * Math.sin(11 * x - 12 * y);
    const flow =
      0.52 * Math.sin(9 * m - 6 * n) +
      0.33 * Math.cos(14 * n + 5 * m) +
      0.18 * Math.sin(22 * m + 17 * n);
    const locks =
      0.62 * Math.cos(32 * m - 15 * n + 3 * flow) + 0.38 * Math.sin(51 * n + 23 * m + 2 * flow);
    const wisps =
      Math.sin(83 * m + 17 * n + 4 * locks) * Math.cos(61 * n - 39 * m) +
      0.43 * Math.cos(133 * m + 94 * n);
    const tuft = 0.74 * locks + 0.26 * wisps;
    const wave = WAVE.flow * flow + WAVE.tuft * tuft;
    const loft = LOFT.flow * flow + LOFT.tuft * tuft;
    const vx = x * (0.46 + 0.54 * r) + (0.24 + 0.48 * flow) * z;
    const vy = y * r * r + (1.22 + 0.18 * Math.cos(3 * x)) * z;
    const flyaway = live && rand() < FLYAWAY.chance;
    const scale = flyaway ? FLYAWAY : traits;
    const spread = flyaway ? SPREAD.stray : SPREAD.regular;
    const angle = Math.atan2(vy, vx) - wave - (rand() - 0.5) * spread;
    const bend = BEND.tuft * tuft + BEND.flow * flow + (rand() - 0.5) * BEND.variation;
    const length = (0.068 + 0.088 * rand() + 0.047 * rand()) * (0.766 + 0.294 * r * r);
    const reach = length * (1 + loft) * scale.length;
    const width = (0.00119 + 0.00248 * rand()) * scale.width;
    const shade =
      RELIEF.flow * flow +
      RELIEF.locks * locks +
      RELIEF.wisps * wisps +
      RELIEF.loft * loft +
      RELIEF.variation * (rand() - 0.5);
    const phase = rand();
    const flex = rand();

    output[offset++] = x;
    output[offset++] = y;
    output[offset++] = reach * Math.cos(angle);
    output[offset++] = reach * Math.sin(angle);
    output[offset++] = bend;
    output[offset++] = phase;
    output[offset++] = ROOT_LOFT + SHADE_GAIN * shade + GLINT_GAIN * flex ** 7;
    output[offset++] = width;
    output[offset++] = flex;
    output[offset++] = turn;
  }
  return output;
}

const PROFILE_STEP = TAU / RADIAL_SAMPLES;
const PROFILE_SPAN = 10;
const PROFILE_WINDOW = 2 * PROFILE_SPAN + 1;
const HALF_OCCLUSION_CURVATURE = 4;
const UNIT_X = Float32Array.from({ length: RADIAL_SAMPLES }, (_, i) => Math.cos(i * PROFILE_STEP));
const UNIT_Y = Float32Array.from({ length: RADIAL_SAMPLES }, (_, i) => Math.sin(i * PROFILE_STEP));

function wrapSample(i: number): number {
  return (i + RADIAL_SAMPLES) % RADIAL_SAMPLES;
}

function boxSmooth(input: ArrayLike<number>, output: Float64Array) {
  let sum = 0;
  for (let i = -PROFILE_SPAN; i <= PROFILE_SPAN; i++) sum += input[wrapSample(i)]!;
  for (let i = 0; i < RADIAL_SAMPLES; i++) {
    output[i] = sum / PROFILE_WINDOW;
    sum += input[wrapSample(i + PROFILE_SPAN + 1)]! - input[wrapSample(i - PROFILE_SPAN)]!;
  }
}

function createProfileUploader(gl: WebGL2RenderingContext) {
  const samples = new Float32Array(RADIAL_SAMPLES * 4);
  const surface = new Float64Array(RADIAL_SAMPLES);
  const scratch = new Float64Array(RADIAL_SAMPLES);
  let previous: ReadonlyArray<number> | undefined;

  return (
    radii: ReadonlyArray<number>,
    transform: { readonly roll: number; readonly scaleX: number; readonly scaleY: number },
  ): number => {
    if (previous !== radii) {
      boxSmooth(radii, surface);
      boxSmooth(surface, scratch);
      boxSmooth(scratch, surface);
      for (let i = 0; i < RADIAL_SAMPLES; i++) {
        const r = surface[i]!;
        const left = surface[wrapSample(i - 1)]!;
        const right = surface[wrapSample(i + 1)]!;
        const slope = (right - left) / (2 * PROFILE_STEP);
        const second = (right + left - 2 * r) / (PROFILE_STEP * PROFILE_STEP);
        const speed2 = r * r + slope * slope;
        const hollow = Math.max(0, r * second - speed2 - slope * slope);
        samples[4 * i] = radii[i]!;
        samples[4 * i + 1] = slope;
        samples[4 * i + 2] = r;
        samples[4 * i + 3] =
          hollow > 0
            ? hollow / (hollow + HALF_OCCLUSION_CURVATURE * speed2 * Math.sqrt(speed2))
            : 0;
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, RADIAL_SAMPLES, 1, gl.RGBA, gl.FLOAT, samples);
      previous = radii;
    }
    const dx = Math.sin(transform.roll) * transform.scaleX;
    const dy = Math.cos(transform.roll) * transform.scaleY;
    let floor = 0;
    for (let i = 0; i < RADIAL_SAMPLES; i++) {
      floor = Math.max(floor, radii[i]! * (UNIT_X[i]! * dx + UNIT_Y[i]! * dy));
    }
    return floor;
  };
}

const GLSL_LIGHT_DIR = `const vec2 LIGHT = vec2(-.55919, -.82904);`;

const GLSL_HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
const float TAU = ${TAU};
const float BORDER = ${COAT_EXTENT};
${GLSL_LIGHT_DIR}
float sat(float x) { return clamp(x, 0., 1.); }
`;

const GLSL_SPACE = `
const float MIN_RADIUS = 1e-5;
const float FIELD_EXTENT = ${FIELD_EXTENT};
const float COMB_RANGE = ${COMB_RANGE};
const float DENT_RANGE = ${DENT_RANGE};
const float BYTE_MAX = ${BYTE_MAX}.;
const float FIELD_ZERO = ${FIELD_ZERO}.;
const float FIELD_SPAN = ${FIELD_SPAN}.;
uniform vec2 uScreen;
uniform vec4 uScene;
uniform vec2 uTurn;
uniform float uPixel;
uniform sampler2D uProfile;
uniform sampler2D uField;
uniform bool uContact;

mat2 rotation() {
  return mat2(uTurn.x, uTurn.y, -uTurn.y, uTurn.x);
}

vec2 world(vec2 p) {
  return uScene.xy + rotation() * (p * uScene.zw);
}

vec4 deformation(vec2 p) {
  if (!uContact) return vec4(0.);
  vec4 stamp = textureLod(uField, p / (2. * FIELD_EXTENT) + .5, 0.);
  return vec4((stamp.xyz * BYTE_MAX - FIELD_ZERO) * vec3(COMB_RANGE, COMB_RANGE, DENT_RANGE) / FIELD_SPAN, stamp.w);
}

vec4 profileAt(float turn) {
  int n = textureSize(uProfile, 0).x;
  float index = fract(turn) * float(n);
  int i = int(index);
  vec4 a = texelFetch(uProfile, ivec2(i & (n - 1), 0), 0);
  vec4 b = texelFetch(uProfile, ivec2((i + 1) & (n - 1), 0), 0);
  vec4 profile = mix(a, b, fract(index));
  profile.xz = max(vec2(MIN_RADIUS), profile.xz);
  return profile;
}
`;

const GLSL_PILE = `
const float NAP_COVERAGE = .25;
const float NAP_BIAS = -1.03;
const vec2 PIXEL_RANGE = vec2(.045, .22);
const float PILE_RADIUS = 1.055;
const float EDGE_AA = .81;
const float MIN_ALPHA = .001;
uniform sampler2D uCoat;

vec4 coatAt(vec2 disk, float pixel, float compact) {
  vec4 texel = texture(uCoat, .5 + disk / (2. * BORDER), NAP_BIAS * compact);
  float r = length(disk);
  float aa = max(pixel, length(vec2(dFdx(r), dFdy(r)))) * EDGE_AA;
  float coverage = 1. - smoothstep(-aa, aa, r - PILE_RADIUS);
  float alpha = r < BORDER ? texel.a : 0.;
  float blend = mix(compact * NAP_COVERAGE, 1., smoothstep(PIXEL_RANGE.x, PIXEL_RANGE.y, pixel));
  return vec4(texel.rgb / max(texel.a, MIN_ALPHA), mix(alpha, coverage, blend));
}
`;

const GLSL_LIGHTING = `
const vec3 KEY = normalize(vec3(LIGHT, 1.12));
const float WRAP = .48;
const float MID_LIGHT = .639;
const float MID_HEIGHT = .525;
const vec2 BODY_CONTRAST = vec2(1.185, .896);
const vec2 SHEEN = vec2(.073, .039);
const vec3 LUMA = vec3(.2126, .7152, .0722);
const vec2 DARK_RANGE = vec2(-.06, .42);
const float LIGHT_GAIN = .37;
const float MIN_LIGHT_GAIN = .24;
const float HIGHLIGHT_RANGE = .46;
const float TONE_RESERVE = .06;
const float SHOULDER = .12;
const float SPREAD_START = .6;
const float CONTRAST_GAIN = .30;
const float SHADOW_START = .87;
const vec2 SHADOW_CHROMA = vec2(1.7, .8);
const float RECOVERY_BASE = .4;
const float RECOVERY_GAIN = 3.;
const float RECOVERY_LIMIT = .95;
const float CUBIC_WEIGHT = .7;
const float EPSILON = 1e-6;
uniform vec3 uColor;
uniform float uTime;
uniform vec2 uDrift;
uniform float uCompact;
const vec3 HALF_VECTOR = normalize(KEY + vec3(0., 0., 1.));
const vec3 FILL = normalize(vec3(-LIGHT, -.16));
const float GLOSS_POWER = 12.;
const float RIM_POWER = 2.4;
const float RIM_BASE = .44;
const vec2 FIBER_CONTRAST = vec2(1.78, 1.6);
const vec2 RIM_LIGHT = vec2(.44, .32);
const float COMB_SHADE = .025;
const float DENT_SHADE = .09;
const float DENT_SCATTER = .24;
const float RIM_SOFTNESS = .09;
const float CROWN_HEIGHT = 1.26;
const vec2 OCCLUSION = vec2(.209, .125);
const float DRIFT_GAIN = .095;
const vec2 WIND = vec2(.004, .003);
const vec3 WIND_RATE = vec3(2.3, 1.7, 2.1);
const vec3 WIND_PHASE = vec3(-4., -8., 9.);

float wrappedLight(vec3 normal) {
  return sat((dot(normal, KEY) + WRAP) / (1. + WRAP));
}

float rollOff(float delta, float span) {
  return delta * span * inversesqrt(max(EPSILON, span * span + delta * delta));
}

float fiberTone(float luma, float white, float light, float detail) {
  float center = max(TONE_RESERVE, luma - TONE_RESERVE * white * white * white * white);
  float gain = max(MIN_LIGHT_GAIN, LIGHT_GAIN * smoothstep(DARK_RANGE.x, DARK_RANGE.y, luma));
  float span = light > 0. ? HIGHLIGHT_RANGE * (1. - center) : center;
  float tone = center + rollOff(gain * light, span) + gain * detail;
  float mid = clamp(tone, SHOULDER, 1. - SHOULDER);
  return mid + rollOff(tone - mid, SHOULDER);
}

vec3 dyeFiber(vec3 color, float light, float detail) {
  float luma = dot(color, LUMA);
  float low = min(min(color.r, color.g), color.b);
  float high = max(max(color.r, color.g), color.b);
  float weight = smoothstep(SPREAD_START, 1., high - low);
  float contrast = 1. + CONTRAST_GAIN * weight;
  float tone = fiberTone(luma, low, light * contrast, detail * contrast);

  float shadow = max(0., luma - tone) * smoothstep(SHADOW_START, 1., high);
  float chroma = 1. + mix(SHADOW_CHROMA.x, SHADOW_CHROMA.y, weight) * shadow;
  float limit = min(tone / max(luma - low, EPSILON), (1. - tone) / max(high - luma, EPSILON));
  vec3 rgb = tone + (color - luma) * min(chroma, limit);

  float room = dot(LUMA, color * (1. - color));
  float recovery = weight * min(RECOVERY_LIMIT, RECOVERY_BASE + RECOVERY_GAIN * room);
  vec3 axis = clamp(2. * color - luma - .5 * (high + low), -1., 1.);
  vec3 bend = mix(axis, axis * axis * axis, CUBIC_WEIGHT);
  return rgb + recovery * bend * rgb * (1. - rgb);
}

vec2 shift(vec2 p) {
  vec3 phase = uTime * WIND_RATE + p.yyx * WIND_PHASE;
  float r = min(1., dot(p, p));
  vec2 wind = vec2(WIND.x * sin(phase.x) + WIND.y * sin(phase.y),
                   -WIND.x * cos(phase.z));
  return (wind + uDrift * DRIFT_GAIN) * r;
}

float optical(vec2 weights) {
  return mix(weights.x, weights.y, uCompact);
}

vec4 volume(vec2 p, vec4 profile) {
  float radius = profile.z;
  float r2 = dot(p, p);
  float q = sat(r2 / (radius * radius));
  float d = mix(1., radius * radius, q);
  vec2 slope = p + vec2(p.y, -p.x) * (q * profile.y / radius);
  float z = sqrt((1. - q) * d * d * d + RIM_SOFTNESS * r2);
  return vec4(normalize(vec3(CROWN_HEIGHT * slope, z)), profile.w * q * (2. - q));
}

vec3 litColored(vec3 fiberColor, vec4 surface, vec2 tangent, float height, float thin, vec2 touch) {
  mat2 turn = rotation();
  vec2 slope = surface.xy * (sqrt(uScene.z * uScene.w) / uScene.zw);
  vec3 normal = normalize(vec3(turn * slope, surface.z));
  float broad = wrappedLight(normal) - MID_LIGHT;
  float rim = pow(sat(1. - normal.z), RIM_POWER);
  float back = sat(dot(normal, FILL));
  float nh = dot(HALF_VECTOR, normal);
  vec2 h = transpose(turn) * (HALF_VECTOR.xy - normal.xy * ((nh + HALF_VECTOR.z) / (1. + normal.z)));
  vec2 angle = vec2(h.x * h.x - h.y * h.y, 2. * h.x * h.y);
  float parallel2 = .5 * (dot(h, h) + dot(tangent, angle));
  float glint = pow(sat(1. - parallel2), GLOSS_POWER) * sat(nh) * sat(nh);

  float relief = (height - MID_HEIGHT) * (1. - DENT_SCATTER * touch.x);
  float shade = optical(OCCLUSION) * surface.w + DENT_SHADE * touch.x + COMB_SHADE * touch.y;
  float scatter = mix(RIM_BASE, 1., back) * (rim + thin * (1. - uCompact));
  float light = broad * optical(BODY_CONTRAST) - shade;
  light += glint * optical(SHEEN) + scatter * optical(RIM_LIGHT);
  return dyeFiber(fiberColor, light, relief * optical(FIBER_CONTRAST));
}
`;

/**
 * Per-fiber dual-tone character markings computed in body-local coordinates
 * before `dyeFiber` lighting, so individual 10,800 guard strands naturally
 * grow and comb across color boundaries like real Jellycat plush toys.
 */
const GLSL_FUR_PATTERN = `
uniform int uPattern;
uniform vec2 uFaceCenter;

vec3 patternColor(vec2 p, vec3 baseColor) {
  if (uPattern == 0) return baseColor;
  float luma = dot(baseColor, LUMA);
  // Harmonious luxury-plush tones derived from the user's chosen swatch so every color works cleanly.
  vec3 cream = mix(baseColor, vec3(.985, .962, .922), luma < .32 ? .72 : .76);
  vec3 ivory = mix(baseColor, vec3(.97, .95, .89), .80);
  vec3 warmBlush = mix(baseColor, vec3(1.0, .60, .66), luma < .28 ? .34 : .46);
  vec3 darkVelvet = baseColor * (luma < .25 ? .46 : .40) + vec3(.022, .020, .028);
  vec3 softInner = mix(baseColor, vec3(.99, .78, .82), luma < .28 ? .52 : .60);
  vec3 warmGold = mix(baseColor, vec3(.97, .80, .38), .62);

  vec2 f = p - uFaceCenter;
  vec3 col = baseColor;

  if (uPattern == 1) {
    // 1: Puppy: deeper velvet floppy ears + warm cream muzzle cushion + rosy blush
    float earZone = smoothstep(.58, .82, abs(p.x)) * smoothstep(-.36, .08, p.y);
    col = mix(col, mix(baseColor, darkVelvet, .62), earZone);
    float muzzle = 1. - smoothstep(.18, .36, length((f - vec2(0., .24)) / vec2(1.22, .82)));
    col = mix(col, cream, muzzle * .68);
    float blush = 1. - smoothstep(.07, .24, length(vec2(abs(f.x) - .40, f.y - .15)));
    col = mix(col, warmBlush, blush * .34);
  } else if (uPattern == 2) {
    // 2: Shiba: iconic warm cream M-shaped cheek/muzzle mask + tiny cream eyebrow dots + soft inner ears
    float cheekLobe = length((f - vec2(0., .32)) / vec2(1.22, .74));
    float sideCheek = length((vec2(abs(f.x) - .32, f.y - .26)) / vec2(.62, .48));
    float mask = 1. - smoothstep(.54, .74, min(cheekLobe, sideCheek));
    col = mix(col, cream, mask * .84);
    float brow = 1. - smoothstep(.065, .135, length((vec2(abs(f.x) - .23, f.y + .27)) / vec2(1.18, .85)));
    col = mix(col, cream, brow * .58);
    float innerEar = 1. - smoothstep(.09, .22, length(vec2(abs(p.x) - .56, p.y + .58)));
    col = mix(col, cream, innerEar * .36);
  } else if (uPattern == 3) {
    // 3: Evie Duck: sunlit creamy lower belly + warm rosy blush cheeks
    float belly = 1. - smoothstep(.30, .62, length((p - vec2(0., .46)) / vec2(1.05, .74)));
    col = mix(col, cream, belly * .50);
    float blush = 1. - smoothstep(.07, .24, length(vec2(abs(f.x) - .42, f.y - .14)));
    col = mix(col, warmBlush, blush * .48);
  } else if (uPattern == 4) {
    // 4: Panda: iconic deep charcoal-velvet round bear ears + soft cream muzzle + gentle blush
    // On dark swatches (obsidian & slate), lift the head coat to classic silver-ivory plush so dark panda ears pop!
    float darkSwatch = 1. - smoothstep(.14, .40, luma);
    vec3 bodyCoat = mix(baseColor, vec3(.88, .89, .92), darkSwatch * .90);
    vec3 earCoat = mix(darkVelvet, vec3(.13, .14, .17), darkSwatch);
    col = bodyCoat;
    float earMask = 1. - smoothstep(.22, .37, length(vec2(abs(p.x) - .67, p.y + .63)));
    col = mix(col, earCoat, earMask * .92);
    float muzzle = 1. - smoothstep(.18, .36, length((f - vec2(0., .25)) / vec2(1.22, .82)));
    col = mix(col, mix(bodyCoat, vec3(.98, .965, .94), .68), muzzle * .55);
    float blush = 1. - smoothstep(.07, .24, length(vec2(abs(f.x) - .41, f.y - .15)));
    col = mix(col, mix(bodyCoat, vec3(1.0, .64, .70), .44), blush * .36);
  } else if (uPattern == 5) {
    // 5: Fox: crisp dark-velvet ear tips + iconic wide creamy-white cheek/chin fur mask
    float earTip = 1. - smoothstep(.14, .34, length(vec2(abs(p.x) - .66, p.y + .84)));
    col = mix(col, darkVelvet, earTip * .82);
    float cheekLobe = length((f - vec2(0., .32)) / vec2(1.32, .72));
    float sideCheek = length((vec2(abs(f.x) - .38, f.y - .26)) / vec2(.62, .44));
    float mask = 1. - smoothstep(.52, .72, min(cheekLobe, sideCheek));
    col = mix(col, cream, mask * .86);
  } else if (uPattern == 6) {
    // 6: Owl: soft creamy snow-owl facial disc & cozy pale belly feathers + subtle deeper brow
    float belly = 1. - smoothstep(.34, .64, length((p - vec2(0., .38)) / vec2(.96, .82)));
    col = mix(col, cream, belly * .62);
    float faceDisc = 1. - smoothstep(.26, .48, length((vec2(abs(f.x) - .24, f.y + .02)) / vec2(.74, .64)));
    col = mix(col, cream, faceDisc * .46);
    float tuftTip = 1. - smoothstep(.14, .30, length(vec2(abs(p.x) - .66, p.y + .72)));
    col = mix(col, darkVelvet, tuftTip * .42);
  } else if (uPattern == 7) {
    // 7: Whale: wide creamy-white whale belly along lower half + airy sky-cream crown splash + rosy blush
    float belly = smoothstep(.18, .44, p.y - .12 * p.x * p.x);
    col = mix(col, cream, belly * .82);
    float spout = 1. - smoothstep(.16, .34, length((p - vec2(0., -.86)) / vec2(1.3, .95)));
    col = mix(col, mix(baseColor, vec3(.90, .96, 1.0), .75), spout * .75);
    float blush = 1. - smoothstep(.07, .23, length(vec2(abs(f.x) - .42, f.y - .12)));
    col = mix(col, warmBlush, blush * .36);
  } else if (uPattern == 8) {
    // 8: Penguin: iconic snowy-cream penguin oval belly & twin face arches + rosy blush
    float tummy = 1. - smoothstep(.42, .62, length((p - vec2(0., .30)) / vec2(.88, .92)));
    float faceArch = 1. - smoothstep(.24, .42, length((vec2(abs(f.x) - .22, f.y + .04)) / vec2(.66, .70)));
    col = mix(col, cream, max(tummy, faceArch * .92) * .88);
    float blush = 1. - smoothstep(.07, .22, length(vec2(abs(f.x) - .42, f.y - .12)));
    col = mix(col, warmBlush, blush * .42);
  } else if (uPattern == 9) {
    // 9: Dino: soft warm-buttercream belly + lighter pastel crown crest nubs + rosy blush
    float belly = 1. - smoothstep(.32, .56, length((p - vec2(0., .40)) / vec2(.96, .80)));
    col = mix(col, ivory, belly * .74);
    float crest = smoothstep(-.72, -.88, p.y);
    col = mix(col, mix(baseColor, vec3(.98, .93, .66), .58), crest * .78);
    float blush = 1. - smoothstep(.07, .24, length(vec2(abs(f.x) - .42, f.y - .13)));
    col = mix(col, warmBlush, blush * .42);
  } else if (uPattern == 10) {
    // 10: Jade Seal: luminous pale-jade finial crest glow + subtle richer carved base rim
    float knob = smoothstep(-.26, -.54, p.y);
    col = mix(col, mix(baseColor, vec3(.92, 1.0, .96), .30), knob * .72);
    float baseShadow = smoothstep(.52, .84, p.y);
    col = mix(col, darkVelvet, baseShadow * .26);
  } else if (uPattern == 11) {
    // 11: Official Hat: deeper velvet Ming cap wings + subtle imperial-gold brow band above the eyes
    float wing = smoothstep(.62, .86, abs(p.x)) * (1. - smoothstep(.18, .38, abs(p.y - .02)));
    col = mix(col, darkVelvet, wing * .44);
    float bandMask = (1. - smoothstep(.045, .11, abs(p.y + .18))) * (1. - smoothstep(.52, .68, abs(p.x)));
    col = mix(col, warmGold, bandMask * .62);
  } else if (uPattern == 12) {
    // 12: Cat: soft rosy inner ears + delicate cream muzzle puff + rosy cheek blush
    float innerEar = 1. - smoothstep(.08, .21, length((vec2(abs(p.x) - .54, p.y + .58)) / vec2(.85, 1.15)));
    col = mix(col, softInner, innerEar * .68);
    float muzzle = 1. - smoothstep(.15, .32, length((f - vec2(0., .24)) / vec2(1.18, .78)));
    col = mix(col, cream, muzzle * .52);
    float blush = 1. - smoothstep(.07, .24, length(vec2(abs(f.x) - .42, f.y - .14)));
    col = mix(col, warmBlush, blush * .44);
  } else if (uPattern == 13) {
    // 13: Bunny: soft pink-cream inner tall ears + rosy blush + creamy chin puff
    float innerEar = 1. - smoothstep(.065, .18, length((vec2(abs(p.x) - .35, p.y + .66)) / vec2(.50, 1.62)));
    col = mix(col, softInner, innerEar * .78);
    float chin = 1. - smoothstep(.16, .34, length((f - vec2(0., .26)) / vec2(1.15, .74)));
    col = mix(col, cream, chin * .45);
    float blush = 1. - smoothstep(.07, .24, length(vec2(abs(f.x) - .42, f.y - .12)));
    col = mix(col, warmBlush, blush * .46);
  } else if (uPattern == 14) {
    // 14: Sprout: fresh lush spring-leaf crown + cozy rosy cheeks
    float leafZone = smoothstep(-.40, -.64, p.y);
    vec3 leafGreen = vec3(.34, .76, .46);
    col = mix(col, mix(leafGreen, mix(baseColor, leafGreen, .75), .4), leafZone * .90);
    float blush = 1. - smoothstep(.07, .24, length(vec2(abs(f.x) - .40, f.y - .14)));
    col = mix(col, warmBlush, blush * .38);
  } else if (uPattern == 15) {
    // 15: Shield: noble lighter plush inner crest cushion
    float inner = 1. - smoothstep(.56, .76, length((p - vec2(0., -.04)) / vec2(.92, 1.05)));
    col = mix(col, mix(baseColor, cream, .26), inner * .55);
  } else if (uPattern == 16) {
    // 16: Brain: soft warm blush cheeks & creamy center highlight
    float glow = 1. - smoothstep(.35, .72, length(p));
    col = mix(col, mix(baseColor, cream, .24), glow * .45);
    float blush = 1. - smoothstep(.07, .24, length(vec2(abs(f.x) - .42, f.y - .14)));
    col = mix(col, warmBlush, blush * .32);
  } else if (uPattern == 17) {
    // 17: Rocket: cream nosecone stripe + glowing coral-amber exhaust flame at bottom
    float nose = smoothstep(-.56, -.78, p.y);
    col = mix(col, cream, nose * .62);
    float flame = smoothstep(.62, .84, p.y) * (1. - smoothstep(.28, .48, abs(p.x)));
    col = mix(col, vec3(.98, .72, .28), flame * .85);
  } else if (uPattern == 18) {
    // 18: Lightbulb: warm luminous center filament glow + deep slate velvet screw base
    float glow = 1. - smoothstep(.18, .66, length(p - vec2(0., -.18)));
    col = mix(col, ivory, glow * .52);
    float baseScrew = smoothstep(.48, .66, p.y);
    col = mix(col, mix(darkVelvet, vec3(.34, .37, .44), .55), baseScrew * .88);
  } else if (uPattern == 19) {
    // 19: Mug: frothy warm latte-cream top rim + rosy cheeks
    float foam = smoothstep(-.46, -.66, p.y) * (1. - smoothstep(.58, .76, p.x));
    col = mix(col, cream, foam * .84);
    float blush = 1. - smoothstep(.07, .23, length(vec2(abs(f.x) - .38, f.y - .14)));
    col = mix(col, warmBlush, blush * .36);
  } else if (uPattern == 20) {
    // 20: Magnifier: luminous soft lens center + deeper velvet ergonomic handle
    float handle = smoothstep(.42, .68, (p.x + p.y) * .707);
    col = mix(col, darkVelvet, handle * .65);
    float lens = 1. - smoothstep(.36, .64, length(p - vec2(-.10, -.10)));
    col = mix(col, mix(baseColor, cream, .34), lens * .55);
  } else if (uPattern == 21) {
    // 21: Book: creamy-ivory inner pages framed by the velvet colored cover
    float page = (1. - smoothstep(.60, .78, abs(p.x))) * (1. - smoothstep(.50, .68, abs(p.y - .02)));
    col = mix(col, ivory, page * .62);
  } else if (uPattern == 22) {
    // 22: Egg: warm sunlit creamy dome highlight + cozy rosy cheeks
    float crown = 1. - smoothstep(.22, .72, length(p - vec2(-.10, -.28)));
    col = mix(col, ivory, crown * .36);
    float blush = 1. - smoothstep(.07, .24, length(vec2(abs(f.x) - .40, f.y - .12)));
    col = mix(col, warmBlush, blush * .44);
  } else if (uPattern == 23) {
    // 23: Bull: warm ivory plush horns + soft creamy-peach broad snout cushion!
    float horn = smoothstep(.50, .72, abs(p.x)) * smoothstep(-.20, -.46, p.y);
    col = mix(col, ivory, horn * .86);
    float snout = 1. - smoothstep(.28, .48, length((f - vec2(0., .32)) / vec2(1.32, .80)));
    col = mix(col, mix(cream, warmBlush, .26), snout * .78);
  } else if (uPattern == 24) {
    // 24: Camera: darker charcoal top viewfinder plate + soft metallic silver lens ring glow
    float topPlate = smoothstep(-.36, -.54, p.y);
    col = mix(col, darkVelvet, topPlate * .58);
    float lensGlow = 1. - smoothstep(.32, .54, length(p - vec2(0., .14)));
    col = mix(col, mix(baseColor, cream, .26), lensGlow * .42);
  } else if (uPattern == 25) {
    // 25: Palette: playful soft pastel paint-dab accents along the upper-left curve
    float dab1 = 1. - smoothstep(.09, .20, length(p - vec2(-.48, -.44)));
    float dab2 = 1. - smoothstep(.09, .20, length(p - vec2(-.04, -.60)));
    float dab3 = 1. - smoothstep(.09, .20, length(p - vec2(-.60, .02)));
    col = mix(col, vec3(.98, .54, .58), dab1 * .65);
    col = mix(col, vec3(.98, .82, .38), dab2 * .65);
    col = mix(col, vec3(.44, .82, .94), dab3 * .65);
  } else if (uPattern == 26) {
    // 26: Witch Hat: warm golden-amber hatband ribbon woven softly above the brim
    float band = (1. - smoothstep(.05, .13, abs(p.y - .18))) * (1. - smoothstep(.62, .82, abs(p.x)));
    col = mix(col, warmGold, band * .78);
  }
  return col;
}
`;

const GLSL_FIBER = `
layout(location = 0) in vec2 aRoot;
layout(location = 1) in vec4 aGuide;
layout(location = 2) in vec4 aTraits;
const float WAVE_FREQUENCY = 8.5;
const vec2 WAVE_AMPLITUDE = vec2(.024, .013);
const float TIP_FREQUENCY = 1.69;
const float BEND_LIMIT = .365;
const float TIP_TAPER = .84;
const float LOFT_GAIN = .165;
const float LOFT_WAVE = .025;
const float LOFT_FREQUENCY = 11.;
const float MIN_LENGTH = 1e-7;
uniform vec3 uGroom;
out float vEdge;
out vec4 vColor;

float section() {
  vEdge = (gl_VertexID & 1) == 0 ? -1. : 1.;
  return float(gl_VertexID >> 1) * uGroom.y;
}

float strand(float t, vec2 dir, float curvature, out vec2 path, out vec2 tangent) {
  vec2 across = vec2(dir.y, -dir.x) * curvature;
  float phase = aGuide.w * TAU;
  float phi = t * WAVE_FREQUENCY + phase;
  float arch = .5 * TAU * t;
  float tip = phi * TIP_FREQUENCY;
  float bend = aGuide.z * sin(arch) + WAVE_AMPLITUDE.x * (sin(phi) - sin(phase))
               + WAVE_AMPLITUDE.y * t * sin(tip);
  float turn = aGuide.z * .5 * TAU * cos(arch) + WAVE_AMPLITUDE.x * WAVE_FREQUENCY * cos(phi)
               + WAVE_AMPLITUDE.y * (sin(tip) + t * WAVE_FREQUENCY * TIP_FREQUENCY * cos(tip));
  float limit = 1. / (1. + abs(bend) / BEND_LIMIT);
  tangent = dir + across * turn * limit * limit;
  path = dir * t + across * bend * limit;
  return aTraits.x + LOFT_GAIN * t + LOFT_WAVE * sin(phase + t * LOFT_FREQUENCY);
}

float extrude(inout vec2 p, inout vec2 tangent, float t, float pixel) {
  tangent /= max(MIN_LENGTH, length(tangent));
  float width = aTraits.y * uGroom.x * (1. - TIP_TAPER * t * t);
  float span = max(width, pixel);
  p += vec2(-tangent.y, tangent.x) * span * vEdge;
  return width / span;
}

vec2 axis(vec2 n) {
  return vec2(n.x * n.x - n.y * n.y, 2. * n.x * n.y);
}
`;

const FULLSCREEN_VERT = `#version 300 es
precision highp float;
out vec2 vPoint;
void main() {
  vPoint = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  gl_Position = vec4(vPoint, 0., 1.);
}
`;

const UNDERCOAT_FRAG =
  GLSL_HEADER +
  `
const float BACKING_HEIGHT = .485;
const float EDGE_INSET = .07;
const float EDGE_OUTSET = .012;
in vec2 vPoint;
out vec4 frag;
void main() {
  float alpha = 1. - smoothstep(-EDGE_INSET, EDGE_OUTSET, length(vPoint * BORDER) - 1.);
  frag = vec4(.5, .5, BACKING_HEIGHT, 1.) * alpha;
}
`;

const BAKE_STRAND_VERT =
  GLSL_HEADER +
  GLSL_FIBER +
  `
const vec2 OPACITY = vec2(.92, .29);
uniform float uTexel;
void main() {
  float t = section();
  vec2 p, tangent;
  float loft = strand(t, aGuide.xy, 1., p, tangent);
  float coverage = extrude(p, tangent, t, uTexel);
  vColor = vec4(axis(tangent) * .5 + .5, sat(loft), (OPACITY.x - OPACITY.y * t * t) * coverage);
  gl_Position = vec4((aRoot + p) / BORDER, 0., 1.);
}
`;

const BAKE_STRAND_FRAG =
  GLSL_HEADER +
  `
in vec4 vColor;
in float vEdge;
out vec4 frag;
void main() {
  float alpha = vColor.a * (1. - vEdge * vEdge);
  frag = vec4(vColor.rgb * alpha, alpha);
}
`;

const COAT_FRAG =
  GLSL_HEADER +
  GLSL_SPACE +
  GLSL_PILE +
  GLSL_LIGHTING +
  GLSL_FUR_PATTERN +
  `
const float PRESS_LIGHT = .115;
const float DARK_PRESS_LIMIT = .26;
const float PRESS_SHEEN = .21;
const vec2 PRESS_SLOPE = vec2(.035, .4);
const vec2 PRESS_LOFT = vec2(.4, .61);
const float DENT_STEP = .065;
const float DENT_SLOPE = 1.11;
const float DENT_PRESS = .049;
const float COMB_TILT = .23;
const float COMB_GAIN = .48;
const float MIN_LOFT_RADIUS = .0284;
const float TUFT_GAIN = .18;
const float TUFT_SLOPE = .50;
const float LIGHT_REACH = .044;
const float CAVITY_SHADE = .34;
const vec3 SHADOW_TINT = vec3(.135, .081, .065);
const vec3 CONTACT = vec3(5.4, 140., .188);
const vec3 AMBIENT = vec3(2.15, 45., .119);
uniform vec4 uShadow;
in vec2 vPoint;
out vec4 frag;

vec4 ground(vec2 screen) {
  if (uShadow.w <= 0.) return vec4(0.);
  vec2 q = (screen - uShadow.xy) / uShadow.z;
  float contact = CONTACT.z * exp(-dot(q * q, CONTACT.xy));
  float ambient = AMBIENT.z * exp(-dot(q * q, AMBIENT.xy));
  return vec4(SHADOW_TINT, 1.) * ((ambient + contact) * uShadow.w);
}

vec2 relief(vec2 disk, float height) {
  vec2 uv = .5 + disk / (2. * BORDER);
  float texels = float(textureSize(uCoat, 0).x) / (2. * BORDER);
  float lod = log2(max(uPixel, MIN_LOFT_RADIUS) * texels);
  vec2 offset = transpose(rotation()) * LIGHT * (LIGHT_REACH / (2. * BORDER));
  vec4 local = textureLod(uCoat, uv, lod);
  vec4 ahead = textureLod(uCoat, uv + offset, lod);
  float loft = local.b / max(MIN_ALPHA, local.a);
  float slope = loft * ahead.a - ahead.b;
  float cavity = max(0., loft - height);
  float raised = height + TUFT_GAIN * (height - loft) - cavity * CAVITY_SHADE + slope * TUFT_SLOPE;
  return vec2(raised, 1. - local.a);
}

void main() {
  vec2 screen = vPoint * uScreen;
  mat2 inverseTurn = transpose(rotation());
  vec2 p = inverseTurn * (screen - uScene.xy) / uScene.zw;
  vec4 stamp = deformation(screen);
  vec2 bend = inverseTurn * stamp.xy;
  vec2 material = p - shift(p) - COMB_GAIN * bend + p * stamp.z * DENT_PRESS;
  vec4 profile = profileAt(atan(material.y, material.x + 1e-8) / TAU);
  vec2 disk = material / mix(1., profile.x, sat(length(material) / profile.x));
  vec4 silk = coatAt(disk, uPixel / profile.x, uCompact);
  vec4 coat = vec4(0.);
  if (silk.a > MIN_ALPHA) {
    vec2 tuft = relief(disk, silk.b);
    vec4 surface = volume(material, profile);
    vec3 col = patternColor(material, uColor);
    float sheen = 0.;
    if (uContact) {
      vec2 h = vec2(DENT_STEP, 0.);
      vec2 dent = vec2(deformation(screen + h).z - deformation(screen - h).z,
                       deformation(screen + h.yx).z - deformation(screen - h.yx).z) * DENT_SLOPE;
      surface.xy += inverseTurn * dent - COMB_TILT * bend;
      float facing = max(0., dot(dent, LIGHT));
      float peak = max(col.r, max(col.g, col.b));
      float dark = 1. - smoothstep(0., DARK_PRESS_LIMIT, peak);
      float ridge = smoothstep(PRESS_SLOPE.x, PRESS_SLOPE.y, facing);
      sheen = PRESS_SHEEN * dark * ridge * smoothstep(PRESS_LOFT.x, PRESS_LOFT.y, tuft.x);
      tuft.x += PRESS_LIGHT * facing;
    }
    vec3 rgb = litColored(col, surface, silk.rg * 2. - 1., tuft.x, tuft.y, stamp.zw);
    coat = vec4(mix(rgb, vec3(1.), sheen) * silk.a, silk.a);
  }
  frag = coat + ground(screen) * (1. - coat.a);
}
`;

const LIVE_GUARD_VERT =
  GLSL_HEADER +
  GLSL_SPACE +
  GLSL_LIGHTING +
  GLSL_FUR_PATTERN +
  GLSL_FIBER +
  `
const vec2 NAP_GUIDE = vec2(.72, 1.28);
const vec2 CURVATURE = vec2(1.12, .74);
const float SURFACE_TURN = .84;
const float PIXEL_PAD = .9;
const vec2 FLEX = vec2(.52, .73);
const float FLUTTER = .0055;
const vec2 FLUTTER_RATE = vec2(1.24, 1.17);
const vec2 FLUTTER_PHASE = vec2(3., 4.);
const vec2 PUFF_PHASE = vec2(2.45, .73);
const float PUFF = .007;
const vec2 DRAG = vec2(.29, .17);
const float ROOT_COMB = .23;
const vec2 TIP_FLEX = vec2(.25, 1.35);
const vec2 TIP_COMB = vec2(.85, .31);
const float PRESS_RETRACTION = .29;
const float PRESS_INSET = .036;
const float TIP_LOFT = .047;
const float TIP_SCATTER = .37;
const float TIP_ALPHA = .29;
const vec2 OPACITY = vec2(.35, .48);
const float DENSITY_FADE = .12;

void main() {
  float t = section();
  vec4 profile = profileAt(aTraits.w);
  vec2 base = aRoot * (profile.x / mix(profile.x, 1., length(aRoot)));
  vec4 surface = volume(base, profile);
  vec2 dir = aGuide.xy + (surface.xy - aRoot) * (length(aGuide.xy) * SURFACE_TURN);
  vec2 across = vec2(dir.y, -dir.x);
  dir = mix(dir, dir * NAP_GUIDE.x + across * (aGuide.w - .5) * NAP_GUIDE.y, uCompact);
  vec2 p, tangent;
  float loft = strand(t, dir, optical(CURVATURE), p, tangent);

  vec4 touch = deformation(world(base + shift(base)));
  vec2 comb = transpose(rotation()) * touch.xy;
  float flex = FLEX.x + FLEX.y * aTraits.z;
  float beat = uTime * (FLUTTER_RATE.x + aTraits.z) + aGuide.w * TAU;
  vec2 flutter = vec2(sin(beat - base.y * FLUTTER_PHASE.x),
                      -cos(beat * FLUTTER_RATE.y + base.x * FLUTTER_PHASE.y)) * FLUTTER;
  vec2 puff = surface.xy * (PUFF * sin(uTime * PUFF_PHASE.x - PUFF_PHASE.y * t));
  vec2 loose = (uDrift * (DRAG.x + DRAG.y * t) + flutter + puff) * flex;
  vec2 tip = comb * (TIP_COMB.x + TIP_COMB.y * aGuide.w) - dir * (PRESS_RETRACTION * touch.z);
  tip *= min(TIP_FLEX.y, flex + TIP_FLEX.x);
  p += base + shift(base + p) + ROOT_COMB * comb + tip * t + loose * t * t - surface.xy * PRESS_INSET * touch.z;
  tangent += tip + loose * 2. * t;
  float coverage = extrude(p, tangent, t, uPixel * PIXEL_PAD);

  vec3 col = patternColor(base, uColor);
  vec3 rgb = litColored(col, surface, axis(tangent), loft + TIP_LOFT * t, t * TIP_SCATTER, touch.zw);
  float opacity = (OPACITY.x + OPACITY.y * aTraits.z) * (1. - TIP_ALPHA * t * t);
  float visible = smoothstep(0., max(1., DENSITY_FADE * uGroom.z), uGroom.z - float(gl_InstanceID));
  vColor = vec4(rgb, opacity * coverage * visible);
  gl_Position = vec4(world(p) / uScreen, 0., 1.);
}
`;

const LIVE_GUARD_FRAG =
  GLSL_HEADER +
  `
const vec2 EDGE_FADE = vec2(.32, 1.04);
in vec4 vColor;
in float vEdge;
out vec4 frag;
void main() {
  float alpha = vColor.a * (1. - smoothstep(EDGE_FADE.x, EDGE_FADE.y, abs(vEdge)));
  frag = vec4(vColor.rgb * alpha, alpha);
}
`;

const FELT_QUAD_VERT = `#version 300 es
precision highp float;
const vec2 CORNERS[4] = vec2[](vec2(-1., -1.), vec2(1., -1.), vec2(-1., 1.), vec2(1., 1.));
uniform vec4 bounds;
uniform vec2 translate;
uniform vec2 scale;
uniform vec2 turn;
uniform vec2 view;
out vec2 p;
void main() {
  p = bounds.xy + CORNERS[gl_VertexID] * bounds.zw;
  vec2 scaled = p * scale;
  vec2 world = translate + vec2(scaled.x * turn.x - scaled.y * turn.y, scaled.x * turn.y + scaled.y * turn.x);
  gl_Position = vec4(world.x * view.x, -world.y * view.y, 0., 1.);
}
`;

const FELT_FRAG = `#version 300 es
precision highp float;
precision highp int;
const int MAX_PATH_POINTS = ${MAX_PATH_POINTS};
const float MIN_PIXEL_WIDTH = 1e-6;
const float MIN_EDGE_SQUARED = 1e-12;
in vec2 p;
uniform vec2 vertices[MAX_PATH_POINTS];
uniform int count;
uniform vec3 tint;
out vec4 result;

float distanceToPath(out vec2 outward) {
  float nearest = 1e9;
  outward = vec2(0., 1.);
  bool inside = false;
  vec2 a = vertices[count - 1];
  for (int i = 0; i < MAX_PATH_POINTS; ++i) {
    if (i >= count) break;
    vec2 b = vertices[i];
    vec2 edge = b - a;
    vec2 offset = p - a;
    float t = clamp(dot(offset, edge) / max(dot(edge, edge), MIN_EDGE_SQUARED), 0., 1.);
    vec2 delta = offset - edge * t;
    float d2 = dot(delta, delta);
    if (d2 < nearest) {
      nearest = d2;
      outward = delta;
    }
    if ((a.y > p.y) != (b.y > p.y)) {
      float crossX = a.x + ((p.y - a.y) * edge.x) / (b.y - a.y);
      if (p.x < crossX) inside = !inside;
    }
    a = b;
  }
  float dist = sqrt(nearest);
  outward = dist > MIN_PIXEL_WIDTH ? outward / dist : vec2(0., 1.);
  return inside ? -dist : dist;
}

${GLSL_LIGHT_DIR}
const vec3 HASH_SCALE = vec3(.1031, .1030, .0973);
const float HASH_OFFSET = 33.33;
const float TUFT_SCALE = .28;
const vec2 GRAIN_STRETCH = vec2(1., .62);
const vec2 CROSS_STRETCH = vec2(.94, .59);
const vec2 TUFT_SHIFT = vec2(1.7, 1.3);
const float CROSS_GAIN = .63;
const vec2 CONTACT_WIDTH = vec2(.025, .072);
const vec2 CONTACT_DEPTH = vec2(.10, .225);
const float MIN_CONTACT_PX = 1.5;
const float NAP_CONTACT = .12;
const vec2 BEVEL_LIGHT = vec2(.051, .044);
const float FELT_BEVEL = .042;
const float EDGE_SOFTNESS = 1.12;
const float ICON_SOFTNESS = .652;
const vec2 THIN_EYE = vec2(.008, .044);
const float GRAIN_INSET = 1.65;
const float GRAIN_SCALE = 177.;
const float GRAIN_GAIN = .075;
const vec2 FELT_SIZE = vec2(.28, .32);
const vec2 LEFT_SEED = vec2(13.71, 37.83);
const vec2 RIGHT_SEED = vec2(79.17, 11.59);
const vec2 GRAIN_FOOTPRINT = vec2(.77, 1.78);
const vec2 STITCH_WIDTH = vec2(1., 2.4);
const float STITCH_WEIGHT = .18;
uniform vec4 uFeltPose;
uniform vec4 uFeltBasis;
uniform vec4 uFeltArc;
uniform int uEyeIndex;
uniform float uCompact;

float hash(vec2 q) {
  vec3 h = fract(q.xyx * HASH_SCALE);
  h += dot(h, h.yzx + HASH_OFFSET);
  return fract((h.x + h.y) * h.z);
}

float noise(vec2 q) {
  vec2 i = floor(q), f = fract(q);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x),
             mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
}

vec2 feltUV() {
  vec4 arc = uFeltArc;
  vec2 q = mat2(uFeltBasis.xy, uFeltBasis.zw) * (p - uFeltPose.xy);
  if (arc.w != 0.) {
    q.y += arc.x;
    float angle = atan(q.x * arc.z, 1. - q.y * arc.z);
    float t = clamp(angle / arc.w, -1., 1.);
    vec2 tangent = vec2(cos(t * arc.w), sin(t * arc.w));
    vec2 center = vec2(1., tangent.y / (1. + tangent.x)) * (tangent.y / arc.z);
    vec2 delta = q - center;
    q = vec2(t * arc.y + dot(delta, tangent), dot(delta, vec2(-tangent.y, tangent.x)));
  }
  vec2 seed = uEyeIndex == 0 ? LEFT_SEED : RIGHT_SEED;
  return q / uFeltPose.zw * FELT_SIZE * GRAIN_SCALE + seed;
}

void main() {
  vec2 direction;
  float edge = distanceToPath(direction);
  vec2 outward = edge < 0. ? -direction : direction;
  vec2 gradient = vec2(dot(outward, dFdx(p)), dot(outward, dFdy(p)));
  float pixel = max(length(gradient), MIN_PIXEL_WIDTH);
  float aa = mix(EDGE_SOFTNESS, ICON_SOFTNESS, smoothstep(THIN_EYE.x, THIN_EYE.y, pixel)) * pixel;
  float widthPx = min(uFeltPose.z, uFeltPose.w) / pixel;
  float resolved = smoothstep(STITCH_WIDTH.x, STITCH_WIDTH.y, widthPx);
  float stitch = STITCH_WEIGHT * (1. - resolved);
  float coverage = 1. - smoothstep(-aa, aa, edge - stitch * pixel);

  float facing = dot(gradient / pixel, vec2(LIGHT.x, -LIGHT.y));
  float away = .5 - .5 * facing;
  float width = mix(CONTACT_WIDTH.x, CONTACT_WIDTH.y, away);
  float depth = mix(CONTACT_DEPTH.x, CONTACT_DEPTH.y, away) * (1. + uCompact * NAP_CONTACT);
  float spread = max(width, MIN_CONTACT_PX * pixel);
  float shadow = depth * (1. - smoothstep(0., spread, edge));

  vec2 uv = feltUV();
  float footprint = max(length(dFdx(uv)), length(dFdy(uv)));
  float detail = 1. - smoothstep(GRAIN_FOOTPRINT.x, GRAIN_FOOTPRINT.y, footprint);
  float grain = 0.;
  if (detail > 0. && edge < 0.) {
    float tuft = noise(uv * TUFT_SCALE);
    grain = noise(uv * GRAIN_STRETCH + tuft * TUFT_SHIFT.x) - .5;
    grain += CROSS_GAIN * (noise(uv.yx * CROSS_STRETCH - tuft * TUFT_SHIFT.y) - .5);
    grain *= smoothstep(0., GRAIN_INSET * aa, -edge);
  }
  float bevel = smoothstep(-FELT_BEVEL, 0., edge);
  float relief = (BEVEL_LIGHT.x * facing - BEVEL_LIGHT.y) * bevel;
  vec3 thread = tint + resolved * relief + detail * GRAIN_GAIN * grain;
  float alpha = coverage + shadow * (1. - coverage);
  result = vec4(clamp(thread, 0., 1.) * coverage, alpha);
}
`;

interface GlProgram {
  readonly handle: WebGLProgram;
  use(): void;
  set(name: string, ...values: ReadonlyArray<number>): void;
  setInt(name: string, value: number): void;
  setVec2Array(name: string, data: Float32Array): void;
  dispose(): void;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Failed to allocate WebGL2 shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "Unknown shader error";
    gl.deleteShader(shader);
    throw new Error(`Evie plush shader compile failed: ${log}`);
  }
  return shader;
}

function createGlProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): GlProgram {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const handle = gl.createProgram();
  if (!handle) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    throw new Error("Failed to allocate WebGL2 program");
  }
  gl.attachShader(handle, vert);
  gl.attachShader(handle, frag);
  gl.linkProgram(handle);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(handle) ?? "Unknown link error";
    gl.deleteProgram(handle);
    throw new Error(`Evie plush program link failed: ${log}`);
  }

  const locations = new Map<string, WebGLUniformLocation | null>();
  function loc(name: string): WebGLUniformLocation | null {
    if (!locations.has(name)) {
      locations.set(name, gl.getUniformLocation(handle!, name));
    }
    return locations.get(name) ?? null;
  }

  return {
    handle,
    use() {
      gl.useProgram(handle);
    },
    set(name, ...values) {
      const l = loc(name);
      if (!l) return;
      switch (values.length) {
        case 1:
          gl.uniform1f(l, values[0]!);
          break;
        case 2:
          gl.uniform2f(l, values[0]!, values[1]!);
          break;
        case 3:
          gl.uniform3f(l, values[0]!, values[1]!, values[2]!);
          break;
        case 4:
          gl.uniform4f(l, values[0]!, values[1]!, values[2]!, values[3]!);
          break;
      }
    },
    setInt(name, value) {
      const l = loc(name);
      if (l) gl.uniform1i(l, value);
    },
    setVec2Array(name, data) {
      const l = loc(name);
      if (l) gl.uniform2fv(l, data);
    },
    dispose() {
      gl.deleteProgram(handle);
    },
  };
}

function createTexture2D(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  internalFormat: number,
  mipmap = false,
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error("Failed to allocate WebGL2 texture");
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(
    gl.TEXTURE_2D,
    mipmap ? Math.floor(Math.log2(Math.max(width, height))) + 1 : 1,
    internalFormat,
    width,
    height,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const isFloat = internalFormat === gl.RGBA32F;
  gl.texParameteri(
    gl.TEXTURE_2D,
    gl.TEXTURE_MIN_FILTER,
    isFloat ? gl.NEAREST : mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, isFloat ? gl.NEAREST : gl.LINEAR);
  return tex;
}

function buildFeltFeatureContour(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  angle: number,
  kind: Exclude<EviePlushFeatureKind, "none">,
): Array<{ readonly x: number; readonly y: number }> {
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const count = 24;
  const pts: Array<{ readonly x: number; readonly y: number }> = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU;
    let lx = Math.cos(a);
    let ly = Math.sin(a);
    if (kind === "cocoa-nose" || kind === "pink-nose") {
      // Soft rounded Jellycat button/heart nose
      const topFlatten = ly < 0 ? 0.8 : 1.06;
      const bottomTaper = ly > 0 ? 1 - 0.24 * ly : 1 + 0.06 * -ly;
      lx *= bottomTaper;
      ly *= topFlatten;
    } else if (kind === "duck-bill") {
      // Plump rounded smiling plush duck bill
      const smileLift = -0.15 * lx * lx;
      ly = ly * (ly < 0 ? 0.84 : 1.06) + smileLift;
    } else if (kind === "small-beak") {
      // Compact warm baby penguin triangular-oval beak
      const taper = ly > 0 ? 1 - 0.42 * ly : 1 + 0.05 * -ly;
      lx *= taper;
      ly *= ly < 0 ? 0.72 : 1.12;
    } else if (kind === "owl-beak") {
      // Cute rounded diamond owl beak
      const k = 1 - 0.22 * Math.abs(ly);
      lx *= k;
    } else if (kind === "bull-snout") {
      // Gentle cute oval cow/bull nose dot
      ly *= 0.88;
    }
    const sx = lx * rx;
    const sy = ly * ry;
    pts.push({
      x: cx + sx * cosA - sy * sinA,
      y: cy + sx * sinA + sy * cosA,
    });
  }
  return pts;
}

export interface EviePlushMaterialOptions {
  readonly pattern: EviePlushPatternId;
  readonly feature: EviePlushFeatureKind;
  readonly brush: boolean;
}

const EVIE_PLUSH_MATERIAL_BASE = defineMaterial<EviePlushMaterialOptions>({
  name: "evie-character-plush",
  contact: true,
  defaults: {
    pattern: "none",
    feature: "none",
    brush: true,
  },
  create({ gl, onDispose }) {
    const emptyVao = gl.createVertexArray();
    const ribbonVao = gl.createVertexArray();
    const ribbonBuffer = gl.createBuffer();
    if (!emptyVao || !ribbonVao || !ribbonBuffer) {
      throw new Error("Failed to allocate WebGL2 VAOs/buffers for Evie plush");
    }

    const feltProg = createGlProgram(gl, FELT_QUAD_VERT, FELT_FRAG);
    const coatProg = createGlProgram(gl, FULLSCREEN_VERT, COAT_FRAG);
    const guardProg = createGlProgram(gl, LIVE_GUARD_VERT, LIVE_GUARD_FRAG);

    const coatTex = createTexture2D(gl, COAT_SIZE, COAT_SIZE, gl.RGBA8, true);
    const profileTex = createTexture2D(gl, RADIAL_SAMPLES, 1, gl.RGBA32F, false);
    const fieldTex = createTexture2D(gl, FIELD_RESOLUTION, FIELD_RESOLUTION, gl.RGBA8, false);

    // Configure instanced guard-strand vertex layout and bake 30,200 underfur+pile strands ONCE.
    gl.bindVertexArray(ribbonVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, ribbonBuffer);
    const bytes = Float32Array.BYTES_PER_ELEMENT;
    let attrOffset = 0;
    for (const [index, width] of ATTRIBUTES.entries()) {
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, width, gl.FLOAT, false, STRIDE * bytes, attrOffset);
      attrOffset += width * bytes;
      gl.vertexAttribDivisor(index, 1);
    }

    const fbo = gl.createFramebuffer();
    const undercoatProg = createGlProgram(gl, FULLSCREEN_VERT, UNDERCOAT_FRAG);
    const bakeStrandProg = createGlProgram(gl, BAKE_STRAND_VERT, BAKE_STRAND_FRAG);
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, coatTex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error("Incomplete Evie plush bake framebuffer");
      }
      gl.viewport(0, 0, COAT_SIZE, COAT_SIZE);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      gl.bindVertexArray(emptyVao);
      undercoatProg.use();
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindVertexArray(ribbonVao);
      bakeStrandProg.use();
      bakeStrandProg.set("uTexel", (2 * COAT_EXTENT) / COAT_SIZE);
      gl.bindBuffer(gl.ARRAY_BUFFER, ribbonBuffer);

      gl.bufferData(
        gl.ARRAY_BUFFER,
        generateGroomRoots(UNDERFUR_COUNT, "underfur"),
        gl.STATIC_DRAW,
      );
      bakeStrandProg.set("uGroom", BAKED_WIDTH, 1 / BAKED_SEGMENTS, UNDERFUR_COUNT);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (BAKED_SEGMENTS + 1), UNDERFUR_COUNT);

      gl.bufferData(gl.ARRAY_BUFFER, generateGroomRoots(PILE_COUNT, "pile"), gl.STATIC_DRAW);
      bakeStrandProg.set("uGroom", BAKED_WIDTH, 1 / BAKED_SEGMENTS, PILE_COUNT);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (BAKED_SEGMENTS + 1), PILE_COUNT);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, coatTex);
      gl.generateMipmap(gl.TEXTURE_2D);

      // Upload live 10,800 guard hairs into the same instanced buffer.
      gl.bufferData(gl.ARRAY_BUFFER, generateGroomRoots(GUARD_COUNT, "guard"), gl.STATIC_DRAW);
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.deleteFramebuffer(fbo);
      undercoatProg.dispose();
      bakeStrandProg.dispose();
    }

    const uploadProfile = createProfileUploader(gl);
    const brushes = new Map<object, BrushSampler>();
    const pathBuf = new Float32Array(MAX_PATH_POINTS * 2);

    onDispose(() => {
      brushes.clear();
      feltProg.dispose();
      coatProg.dispose();
      guardProg.dispose();
      gl.deleteTexture(coatTex);
      gl.deleteTexture(profileTex);
      gl.deleteTexture(fieldTex);
      gl.deleteBuffer(ribbonBuffer);
      gl.deleteVertexArray(emptyVao);
      gl.deleteVertexArray(ribbonVao);
    });

    function bindTex(unit: number, tex: WebGLTexture) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
    }

    function uploadFeltPath(
      points: ReadonlyArray<{ readonly x: number; readonly y: number }>,
      pad: number,
    ) {
      const n = Math.min(points.length, MAX_PATH_POINTS);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < n; i++) {
        const pt = points[i]!;
        pathBuf[2 * i] = pt.x;
        pathBuf[2 * i + 1] = pt.y;
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
      }
      feltProg.set(
        "bounds",
        0.5 * (minX + maxX),
        0.5 * (minY + maxY),
        0.5 * (maxX - minX) + pad,
        0.5 * (maxY - minY) + pad,
      );
      feltProg.setVec2Array("vertices", pathBuf);
      feltProg.setInt("count", n);
    }

    function drawBody(input: BodyInput<EviePlushMaterialOptions>) {
      const { instance, options, clock, size, still, pixel, contact, frame, colors } = input;
      const { transform, eyes } = frame;
      const scale = Math.sqrt(transform.scaleX * transform.scaleY);
      const pixels = (VIEW_EXTENT * scale) / pixel;
      const sx = transform.scaleX * BODY_SCALE;
      const sy = transform.scaleY * BODY_SCALE;
      const localPixel = pixel / Math.min(sx, sy);
      const compact = sizeWeight(size * scale, MID_SIZE, SIZE_SLOPE);

      let brushResult = IDLE_BRUSH;
      if (options.brush) {
        let sampler = brushes.get(instance);
        if (!sampler) {
          sampler = createSingleBrush();
          brushes.set(instance, sampler);
        }
        brushResult = sampler(clock, still, contact, transform);
      } else {
        brushes.delete(instance);
      }

      // Compute dynamic 3D projected face center & eye-line tilt for dual-tone fur and felt nose/beak.
      let fcx = 0;
      let fcy = 0;
      let eyeAngle = 0;
      if (eyes.length === 2) {
        const leftEye = eyes[0]!;
        const rightEye = eyes[1]!;
        fcx = 0.5 * (leftEye.x + rightEye.x);
        fcy = 0.5 * (leftEye.y + rightEye.y);
        eyeAngle = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x);
      }

      const patternCode = PATTERN_CODE[options.pattern] ?? 0;

      bindTex(0, coatTex);
      bindTex(1, profileTex);
      const floor = uploadProfile(frame.body.radii, transform);
      bindTex(2, fieldTex);
      if (brushResult.field) {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          FIELD_RESOLUTION,
          FIELD_RESOLUTION,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          brushResult.field,
        );
      }

      const applySharedUniforms = (prog: GlProgram) => {
        prog.use();
        prog.setInt("uProfile", 1);
        prog.setInt("uField", 2);
        prog.setInt("uContact", brushResult.field ? 1 : 0);
        prog.setInt("uPattern", patternCode);
        prog.set("uFaceCenter", fcx, fcy);
        prog.set(
          "uScreen",
          (gl.drawingBufferWidth * pixel) / 2,
          (-gl.drawingBufferHeight * pixel) / 2,
        );
        prog.set("uScene", transform.x, transform.y, sx, sy);
        prog.set("uTurn", Math.cos(transform.roll), Math.sin(transform.roll));
        prog.set("uTime", clock);
        prog.set("uDrift", brushResult.drift[0], brushResult.drift[1]);
        prog.set("uPixel", localPixel);
        prog.set("uCompact", compact);
        prog.set("uColor", colors.body[0], colors.body[1], colors.body[2]);
      };

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      // Pass 1: Baked 30,200-strand plush coat + grounded contact shadow.
      gl.bindVertexArray(emptyVao);
      applySharedUniforms(coatProg);
      coatProg.setInt("uCoat", 0);
      coatProg.set(
        "uShadow",
        transform.x,
        transform.y + floor * BODY_SCALE + FLOOR_CLEARANCE * sy,
        sx,
        SHADOW_OPACITY * (1 - compact) * clamp(sy),
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Pass 2: 10,800 live animated instanced guard hairs.
      if (pixels > MIN_DETAIL) {
        const projected = clamp(pixels / FULL_DETAIL);
        const density = projected ** lerp(DENSITY_POWER, 1, compact);
        const count = GUARD_COUNT * density * ease(pixels, MIN_DETAIL, 2 * MIN_DETAIL);
        const minimum = (NAP_WIDTH * VIEW_EXTENT) / (GUARD_WIDTH * pixels);
        const width = (LIVE_WIDTH ** WIDTH_POWER + minimum ** WIDTH_POWER) ** (1 / WIDTH_POWER);
        gl.bindVertexArray(ribbonVao);
        applySharedUniforms(guardProg);
        guardProg.set("uGroom", width, 1 / LIVE_SEGMENTS, count);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (LIVE_SEGMENTS + 1), Math.ceil(count));
      }

      // Pass 3: Stitched woven-felt eyes + optional 3D-tracked character nose / bill / beak.
      if (eyes.length > 0) {
        const pad = Math.max(
          EYE_PADDING,
          (2 * pixel) / Math.min(transform.scaleX, transform.scaleY),
        );
        gl.bindVertexArray(emptyVao);
        feltProg.use();
        feltProg.set("translate", transform.x, transform.y);
        feltProg.set("scale", transform.scaleX, transform.scaleY);
        feltProg.set("turn", Math.cos(transform.roll), Math.sin(transform.roll));
        feltProg.set(
          "view",
          2 / (gl.drawingBufferWidth * pixel),
          2 / (gl.drawingBufferHeight * pixel),
        );
        feltProg.set("uCompact", compact);

        // Characters whose eye zone sits on bright cream/ivory fur always use crisp dark felt eyes.
        const baseLuma =
          0.2126 * colors.body[0] + 0.7152 * colors.body[1] + 0.0722 * colors.body[2];
        const forceDarkEyes =
          options.pattern === "penguin" ||
          options.pattern === "book" ||
          (options.pattern === "panda" && baseLuma < 0.4);
        const eyeRgb: readonly [number, number, number] = forceDarkEyes
          ? [0.09, 0.09, 0.11]
          : colors.eyes;

        for (const [index, eye] of eyes.entries()) {
          uploadFeltPath(eye.points, pad);
          const [a, b, c, d] = eye.matrix;
          const det = a * d - b * c;
          const inv = Math.abs(det) > Number.EPSILON ? 1 / det : 0;
          feltProg.set("uFeltBasis", d * inv, -b * inv, -c * inv, a * inv);
          feltProg.set("uFeltPose", eye.x, eye.y, eye.width, eye.height);
          feltProg.setInt("uEyeIndex", index);
          const top = eye.points[0]!;
          const bottom = eye.points[Math.floor(eye.points.length / 2)]!;
          const rise =
            ((top.x + bottom.x - 2 * eye.x) * b - (top.y + bottom.y - 2 * eye.y) * a) * inv;
          const half = (eye.width - eye.height) / 2;
          const curved = half > 0 && Math.abs(rise) > MIN_RISE;
          feltProg.set(
            "uFeltArc",
            rise / 2,
            half,
            curved ? (2 * rise) / (half * half + rise * rise) : 0,
            curved ? 2 * Math.atan(rise / half) : 0,
          );
          feltProg.set("tint", eyeRgb[0], eyeRgb[1], eyeRgb[2]);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // Character stitched-felt feature (tiny button nose / warm duck bill / owl beak / penguin beak).
        if (options.feature !== "none" && eyes.length === 2) {
          const leftEye = eyes[0]!;
          const rightEye = eyes[1]!;
          const eyeGap = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
          const perpX = -Math.sin(eyeAngle);
          const perpY = Math.cos(eyeAngle);

          let rx = eyeGap * 0.145;
          let ry = eyeGap * 0.105;
          let dy = eyeGap * 0.42;
          let tint: readonly [number, number, number] = [0.16, 0.12, 0.12];

          switch (options.feature) {
            case "duck-bill":
              rx = eyeGap * 0.41;
              ry = eyeGap * 0.235;
              dy = eyeGap * 0.43;
              tint = [0.95, 0.48, 0.14];
              break;
            case "small-beak":
              rx = eyeGap * 0.22;
              ry = eyeGap * 0.155;
              dy = eyeGap * 0.38;
              tint = [0.95, 0.54, 0.16];
              break;
            case "owl-beak":
              rx = eyeGap * 0.175;
              ry = eyeGap * 0.175;
              dy = eyeGap * 0.3;
              tint = [0.94, 0.68, 0.18];
              break;
            case "pink-nose":
              rx = eyeGap * 0.14;
              ry = eyeGap * 0.1;
              dy = eyeGap * 0.41;
              tint = [0.87, 0.46, 0.56];
              break;
            case "bull-snout":
              rx = eyeGap * 0.16;
              ry = eyeGap * 0.11;
              dy = eyeGap * 0.43;
              tint = [0.22, 0.16, 0.16];
              break;
            case "cocoa-nose":
              rx = eyeGap * 0.145;
              ry = eyeGap * 0.105;
              dy = eyeGap * 0.42;
              tint = [0.17, 0.13, 0.13];
              break;
          }

          const nx = fcx + perpX * dy;
          const ny = fcy + perpY * dy;
          const featurePts = buildFeltFeatureContour(nx, ny, rx, ry, eyeAngle, options.feature);
          uploadFeltPath(featurePts, pad);
          feltProg.set(
            "uFeltBasis",
            Math.cos(eyeAngle),
            -Math.sin(eyeAngle),
            Math.sin(eyeAngle),
            Math.cos(eyeAngle),
          );
          feltProg.set("uFeltPose", nx, ny, rx * 2, ry * 2);
          feltProg.setInt("uEyeIndex", 0);
          feltProg.set("uFeltArc", 0, 0, 0, 0);
          feltProg.set("tint", tint[0], tint[1], tint[2]);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
    }

    function release(instance: object) {
      brushes.delete(instance);
    }

    return { drawBody, release };
  },
});

const CONFIGURED_MATERIAL_CACHE = new Map<string, ConfiguredMaterial<EviePlushMaterialOptions>>();

/** Returns a referentially stable configured Evie plush material for Bloub's player. */
export function getEviePlushMaterial(
  pattern: EviePlushPatternId,
  feature: EviePlushFeatureKind,
  brush: boolean,
): ConfiguredMaterial<EviePlushMaterialOptions> {
  const key = `${pattern}|${feature}|${brush ? "1" : "0"}`;
  let cached = CONFIGURED_MATERIAL_CACHE.get(key);
  if (!cached) {
    cached = EVIE_PLUSH_MATERIAL_BASE.with({ pattern, feature, brush });
    CONFIGURED_MATERIAL_CACHE.set(key, cached);
  }
  return cached;
}
