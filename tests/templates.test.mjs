import { describe, it, expect } from "vitest";
import { templateData, templatePolygon, barInfo } from "../scripts/core/templates.mjs";

const grid = { size: 100, distance: 5 };

describe("measured templates", () => {
  it("circle: radius in squares", () => {
    const p = templatePolygon(templateData({ t: "circle", x: 500, y: 500, distance: 10 }), grid);
    expect(p.length).toBe(40);
    for (const q of p) expect(Math.hypot(q.x - 500, q.y - 500)).toBeCloseTo(200, 5);
  });
  it("cone: starts at the origin and opens around its direction", () => {
    const p = templatePolygon(templateData({ t: "cone", x: 0, y: 0, distance: 15, direction: 0, angle: 90 }), grid);
    expect(p[0]).toEqual({ x: 0, y: 0 });
    expect(p[1].y).toBeCloseTo(-300 * Math.SQRT1_2, 3);
    expect(p.at(-1).y).toBeCloseTo(300 * Math.SQRT1_2, 3);
  });
  it("ray: a rectangle as wide as its width", () => {
    const p = templatePolygon(templateData({ t: "ray", x: 0, y: 0, distance: 30, direction: 0, width: 5 }), grid);
    expect(p.length).toBe(4);
    expect(p[1].x).toBeCloseTo(600, 5);
    expect(Math.abs(p[0].y - p[3].y)).toBeCloseTo(100, 5);
  });
  it("rect: from its corner along the diagonal", () => {
    const p = templatePolygon(templateData({ t: "rect", x: 100, y: 100, distance: Math.hypot(10, 10), direction: 45 }), grid);
    expect(p[2].x).toBeCloseTo(300, 3);
    expect(p[2].y).toBeCloseTo(300, 3);
  });
});

describe("token bars", () => {
  it("fraction and colour", () => {
    expect(barInfo({ value: 5, max: 10 }).pct).toBe(0.5);
    expect(barInfo({ value: 20, max: 10 }).pct).toBe(1);
    expect(barInfo({ value: 0, max: 10 }).color).toBe("rgb(255, 0, 0)");
    expect(barInfo({ value: 10, max: 10 }).color).toBe("rgb(128, 255, 0)");
    expect(barInfo({ value: 3 })).toBeNull();
    expect(barInfo({ value: 10, max: 10 }, 1).color).toBe("rgb(128, 179, 255)");
  });
});
