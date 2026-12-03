import { describe, expect, it } from "vitest";
import { splitUnit } from "./SummaryStats";

describe("splitUnit", () => {
  it("separates a figure from its unit", () => {
    expect(splitUnit("33.17 km")).toEqual({ figure: "33.17", unit: "km" });
    expect(splitUnit("36.0 km/h")).toEqual({ figure: "36.0", unit: "km/h" });
    expect(splitUnit("5:48/km")).toEqual({ figure: "5:48", unit: "/km" });
    expect(splitUnit("53 m")).toEqual({ figure: "53", unit: "m" });
  });

  it("keeps a pair together and takes the unit once", () => {
    expect(splitUnit("157 / 183 bpm")).toEqual({ figure: "157 / 183", unit: "bpm" });
    expect(splitUnit("173 / 190 W (est.)")).toEqual({ figure: "173 / 190", unit: "W (est.)" });
  });

  it("leaves durations and bare numbers whole", () => {
    expect(splitUnit("55m")).toEqual({ figure: "55m", unit: null });
    expect(splitUnit("1h 2m")).toEqual({ figure: "1h 2m", unit: null });
    expect(splitUnit("10.4%")).toEqual({ figure: "10.4%", unit: null });
    expect(splitUnit("549")).toEqual({ figure: "549", unit: null });
    expect(splitUnit("0.89 / 74")).toEqual({ figure: "0.89 / 74", unit: null });
    expect(splitUnit("0.70 / -")).toEqual({ figure: "0.70 / -", unit: null });
  });
});

describe("a text value", () => {
  it("is set as ordinary text, not in the large figure face", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { SummaryStats } = await import("./SummaryStats");
    const html = renderToStaticMarkup(
      createElement(SummaryStats, {
        lead: true,
        stats: [
          { label: "Distance", value: "5.28 km" },
          { label: "Gear", value: "Adidas Evo SL", text: true },
        ],
      }),
    );
    const gear = html.slice(html.indexOf("Gear"));
    expect(gear).toContain("Adidas Evo SL");
    expect(gear).toContain("text-sm");
    expect(gear).not.toContain("font-data");
    expect(html.slice(0, html.indexOf("Gear"))).toContain("font-data");
  });
});
