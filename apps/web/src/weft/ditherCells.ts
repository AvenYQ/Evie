/** Shared 8x8 Bayer ordered dithering primitives for media reveal, placeholders, and future meters. */

export const DITHER_CELL_PX = 2;

/** Recursive 8x8 Bayer matrix normalized into (0, 1) with 64 perceptually uniform levels. */
export const BAYER_8X8: ReadonlyArray<ReadonlyArray<number>> = (() => {
  let matrix: number[][] = [[0]];
  while (matrix.length < 8) {
    const size = matrix.length;
    matrix = Array.from({ length: size * 2 }, (_, y) =>
      Array.from({ length: size * 2 }, (_, x) => {
        const offset = y < size ? (x < size ? 0 : 2) : x < size ? 3 : 1;
        return 4 * matrix[y % size]![x % size]! + offset;
      }),
    );
  }
  return matrix.map((row) => row.map((value) => (value + 0.5) / 64));
})();

export function bayerThreshold(x: number, y: number): number {
  return BAYER_8X8[y & 7]![x & 7]!;
}

/**
 * Cell opacity along a fade of `reach` cells from an anchor edge:
 * denser near the edge and sparser further back without visible banding.
 */
export function bayerCellAlpha(distance: number, reach: number, x: number, y: number): number {
  const safeReach = Math.max(1, reach);
  const near = Math.max(0, 1 - distance / safeReach);
  const density = 0.04 + 1.12 * near ** 1.5;
  return density > bayerThreshold(x, y) ? 0.42 + 0.58 * near ** 0.6 : 0.18 + 0.48 * near ** 1.6;
}

/** Smooth low-frequency organic tide in [0, 1] for waiting media dot-matrix shimmer. */
export function sampleOrganicDitherField(col: number, row: number, phase: number): number {
  const waveA = Math.sin(col * 0.24 + phase * 1.15) * Math.cos(row * 0.21 - phase * 0.85);
  const waveB = Math.sin(col * 0.15 - row * 0.18 + phase * 0.72);
  const waveC = Math.cos((col + row) * 0.12 - phase * 1.45);
  const combined = waveA * 0.46 + waveB * 0.34 + waveC * 0.2;
  return Math.max(0, Math.min(1, 0.46 + combined * 0.38));
}
