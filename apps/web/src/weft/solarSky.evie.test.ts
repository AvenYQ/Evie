import { describe, expect, it } from "vite-plus/test";
import {
  computeFloorOuterUv,
  computeFloorProjectionMetrics,
  evaluateSky,
  FLOOR_INNER_UV,
  formatClockHour,
  normalizeClockHour,
  projectFloorUV,
} from "./solarSky";

describe("solarSky 24-hour optical model", () => {
  it("evaluates East -> Noon -> West floorShear sign and lightX progression", () => {
    const morning = evaluateSky(7.0);
    const noon = evaluateSky(12.25);
    const sunset = evaluateSky(17.8);

    // East = Left (lightX < 0.5), Noon = Center (lightX = 0.5), West = Right (lightX > 0.5)
    expect(morning.lightX).toBeLessThan(0.25);
    expect(noon.lightX).toBeCloseTo(0.5, 2);
    expect(sunset.lightX).toBeGreaterThan(0.8);

    // East sun projects light right (+shear); noon straight down (~0); West sun projects left (-shear)
    expect(morning.floorShear).toBeGreaterThan(0.5);
    expect(Math.abs(noon.floorShear)).toBeLessThan(0.05);
    expect(sunset.floorShear).toBeLessThan(-0.5);
  });

  it("produces compact noon floorReach and elongated golden-hour floorReach", () => {
    const dawn = evaluateSky(6.8);
    const noon = evaluateSky(12.25);
    const goldenSunset = evaluateSky(17.8);

    expect(noon.noonAmt).toBeGreaterThan(0.9);
    expect(noon.goldenAmt).toBeLessThan(0.05);
    expect(goldenSunset.goldenAmt).toBeGreaterThan(0.75);

    expect(noon.floorReach).toBeCloseTo(0.5, 2);
    expect(dawn.floorReach).toBeGreaterThan(0.85);
    expect(goldenSunset.floorReach).toBeGreaterThan(0.85);
    expect(goldenSunset.floorReach).toBeGreaterThan(noon.floorReach * 1.8);
  });

  it("models dusk/dawn blue hour, star emergence, night lamp ambience, and moon arc", () => {
    const noon = evaluateSky(12.3);
    const duskBlue = evaluateSky(19.25);
    const dawnBlue = evaluateSky(5.35);
    const midnight = evaluateSky(23.5);

    expect(noon.blueHour).toBe(0);
    expect(noon.starVis).toBe(0);
    expect(noon.nightAmt).toBe(0);
    expect(noon.lampBase).toBe(0);

    expect(duskBlue.blueHour).toBeGreaterThan(0.7);
    expect(duskBlue.starVis).toBeGreaterThan(0.05);
    expect(duskBlue.lampBase).toBeGreaterThan(0.4);

    expect(dawnBlue.blueHour).toBeGreaterThan(0.3);

    expect(midnight.sunUp).toBe(0);
    expect(midnight.nightAmt).toBe(1);
    expect(midnight.starVis).toBe(1);
    expect(midnight.lampBase).toBeGreaterThanOrEqual(0.85);
    // Moon moves west across the night sky (19:00 -> 05:30)
    expect(evaluateSky(20.0).moonX).toBeLessThan(evaluateSky(2.0).moonX);
    expect(evaluateSky(0.25).moonElev).toBeGreaterThan(0.95);
  });

  it("wraps 24-hour clock seamlessly across midnight and negative/overflow hours", () => {
    expect(normalizeClockHour(24)).toBe(0);
    expect(normalizeClockHour(-1)).toBe(23);
    expect(normalizeClockHour(25.5)).toBe(1.5);
    expect(formatClockHour(17.8)).toBe("17:48");
    expect(formatClockHour(24)).toBe("00:00");

    const atZero = evaluateSky(0);
    const atTwentyFour = evaluateSky(24);
    const atMinusPointOne = evaluateSky(-0.1);
    const atTwentyThreePointNine = evaluateSky(23.9);

    expect(atZero.rgbDark).toEqual(atTwentyFour.rgbDark);
    expect(atZero.rgbLight).toEqual(atTwentyFour.rgbLight);
    expect(atMinusPointOne.rgbDark).toEqual(atTwentyThreePointNine.rgbDark);
    expect(atMinusPointOne.floorShear).toBeCloseTo(atTwentyThreePointNine.floorShear, 5);
  });

  it("computes perspective UV floor projection with spread and directional shear", () => {
    const sunset = evaluateSky(17.8);
    const metrics = computeFloorProjectionMetrics({
      winL: 100,
      winW: 600,
      winBot: 24,
      containerBottom: 164,
      sky: sunset,
    });

    expect(metrics.floorTop).toBe(16);
    expect(metrics.projH).toBeGreaterThan(80);
    expect(metrics.shearPx).toBeLessThan(-40);

    const [topL, topY] = projectFloorUV(metrics, 0, 0);
    const [topR] = projectFloorUV(metrics, 1, 0);
    const [botL, botY] = projectFloorUV(metrics, 0, 1);
    const [botR] = projectFloorUV(metrics, 1, 1);

    expect(topY).toBe(16);
    expect(botY).toBeCloseTo(16 + metrics.projH, 5);
    // Perspective spread widens the far edge by 10%
    expect(botR - botL).toBeCloseTo((topR - topL) * 1.1, 4);
    // Sunset shifts far edge left relative to near edge
    expect((botL + botR) * 0.5).toBeLessThan((topL + topR) * 0.5);
  });

  it("scales OUTER floor UV corner rounding proportionally to outer bezel radius while enclosing INNER", () => {
    const wide = computeFloorOuterUv(760, 28);
    const medium = computeFloorOuterUv(500, 28);
    const narrow = computeFloorOuterUv(280, 28);

    expect(wide.u0).toBe(0.008);
    expect(wide.u1).toBe(0.992);
    expect(wide.rv).toBe(0.28);
    expect(wide.ru).toBe(0.052);
    expect(medium.ru).toBeCloseTo((28 / 500) * 1.15, 5);
    expect(narrow.ru).toBe(0.09);

    for (const outer of [wide, medium, narrow]) {
      expect(outer.u0).toBeLessThan(FLOOR_INNER_UV.u0);
      expect(outer.u1).toBeGreaterThan(FLOOR_INNER_UV.u1);
      // Verify outer top-left corner curve stays strictly outside INNER at INNER's top edge (v = v0).
      const sinAtInnerTop = (FLOOR_INNER_UV.v0 - (outer.v0 + outer.rv)) / outer.rv;
      const cosAtInnerTop = -Math.sqrt(Math.max(0, 1 - sinAtInnerTop * sinAtInnerTop));
      const outerUAtInnerTop = outer.u0 + outer.ru + cosAtInnerTop * outer.ru;
      expect(outerUAtInnerTop).toBeLessThan(FLOOR_INNER_UV.u0 + FLOOR_INNER_UV.ru);
    }
  });
});
