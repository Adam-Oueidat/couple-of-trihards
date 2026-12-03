import { describe, expect, it } from "vitest";
import type { ChartPoint } from "./format";
import { hrZoneOf, powerZoneOf, sessionShape, validHrFloors } from "./zones";

const FLOORS = [0, 132, 165, 183, 198];

describe("zone lookup", () => {
  it("puts a power reading in its Coggan zone, a floor counting as the higher one", () => {
    expect(powerZoneOf(100, 250)).toBe(1);
    expect(powerZoneOf(150, 250)).toBe(2);
    expect(powerZoneOf(190, 250)).toBe(3); // 0.76 x 250
    expect(powerZoneOf(240, 250)).toBe(4);
    expect(powerZoneOf(400, 250)).toBe(7);
  });

  it("puts a heart rate in its zone", () => {
    expect(hrZoneOf(120, FLOORS)).toBe(1);
    expect(hrZoneOf(132, FLOORS)).toBe(2);
    expect(hrZoneOf(170, FLOORS)).toBe(3);
    expect(hrZoneOf(205, FLOORS)).toBe(5);
  });

  it("rejects the unknown zone model", () => {
    expect(validHrFloors([0, 0, 0, 0, 0])).toBe(false);
    expect(validHrFloors(null)).toBe(false);
    expect(validHrFloors(FLOORS)).toBe(true);
  });
});

describe("sessionShape", () => {
  const ride: ChartPoint[] = Array.from({ length: 200 }, (_, i) => ({
    km: i / 10,
    watts: i < 100 ? 150 : 245,
    hr: 140,
  }));

  it("draws a ride with an FTP in power, from zero", () => {
    const shape = sessionShape(ride, { isRide: true, ftp: 250, hrFloors: FLOORS });
    expect(shape?.series).toBe("power");
    expect(shape?.min).toBe(0);
    expect(shape?.bars.length).toBe(96);
    expect(shape?.bars[0]).toEqual({ value: 150, zone: 2 });
    expect(shape?.bars[95]).toEqual({ value: 245, zone: 4 });
    expect(shape?.zones.map((z) => z.name)).toEqual(["Endurance", "Threshold"]);
  });

  it("falls back to heart rate when there is no FTP", () => {
    const shape = sessionShape(ride, { isRide: true, ftp: null, hrFloors: FLOORS });
    expect(shape?.series).toBe("hr");
    expect(shape?.bars[0]?.zone).toBe(2);
    expect(shape?.min).toBeGreaterThan(100);
  });

  it("draws a run in heart rate and leaves gaps where nothing was recorded", () => {
    const run: ChartPoint[] = Array.from({ length: 96 }, (_, i) => ({
      km: i / 10,
      hr: i < 10 ? undefined : 170,
    }));
    const shape = sessionShape(run, { isRide: false, hrFloors: FLOORS });
    expect(shape?.series).toBe("hr");
    expect(shape?.bars[0]).toBeNull();
    expect(shape?.bars[50]).toEqual({ value: 170, zone: 3 });
  });

  it("is null when nothing can be zoned", () => {
    expect(sessionShape(ride, { isRide: false, hrFloors: null })).toBeNull();
    expect(sessionShape(ride.slice(0, 4), { isRide: true, ftp: 250 })).toBeNull();
  });
});
