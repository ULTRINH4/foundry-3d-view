/**
 * Foundry measured templates (spell areas) as ground polygons, and small helpers for the token
 * labels drawn in 3D. Pure, so it can be unit-tested.
 */

/** Normalize a MeasuredTemplate document. Distances are in grid distance units (ft, m...). */
export function templateData(doc) {
  return {
    id: doc.id ?? doc._id,
    t: doc.t ?? "circle",
    x: Number(doc.x) || 0,
    y: Number(doc.y) || 0,
    distance: Math.max(0, Number(doc.distance) || 0),
    direction: Number(doc.direction) || 0,
    angle: Number(doc.angle) || 53.13,
    width: Math.max(0, Number(doc.width) || 0),
    fillColor: doc.fillColor?.css ?? doc.fillColor ?? "#ff6400",
    borderColor: doc.borderColor?.css ?? doc.borderColor ?? "#000000",
    hidden: !!doc.hidden,
  };
}

/**
 * Outline of a template in canvas pixels.
 * @param {object} t      templateData()
 * @param {{size:number, distance:number}} grid  pixels per square, units per square
 * @returns {{x:number,y:number}[]}  closed polygon (first point not repeated)
 */
export function templatePolygon(t, grid) {
  const px = (units) => (units / grid.distance) * grid.size;
  const r = px(t.distance);
  const dir = (t.direction * Math.PI) / 180;
  const pts = [];
  if (t.t === "circle") {
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      pts.push({ x: t.x + Math.cos(a) * r, y: t.y + Math.sin(a) * r });
    }
  } else if (t.t === "cone") {
    const half = ((t.angle || 53.13) * Math.PI) / 360;
    pts.push({ x: t.x, y: t.y });
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const a = dir - half + (i / steps) * half * 2;
      pts.push({ x: t.x + Math.cos(a) * r, y: t.y + Math.sin(a) * r });
    }
  } else if (t.t === "ray") {
    const w = px(t.width || grid.distance) / 2;
    const nx = -Math.sin(dir) * w, ny = Math.cos(dir) * w;
    const ex = t.x + Math.cos(dir) * r, ey = t.y + Math.sin(dir) * r;
    pts.push({ x: t.x + nx, y: t.y + ny }, { x: ex + nx, y: ey + ny }, { x: ex - nx, y: ey - ny }, { x: t.x - nx, y: t.y - ny });
  } else {
    // "rect": Foundry stores the diagonal (distance, direction) from the origin corner
    const dx = Math.cos(dir) * r, dy = Math.sin(dir) * r;
    pts.push({ x: t.x, y: t.y }, { x: t.x + dx, y: t.y }, { x: t.x + dx, y: t.y + dy }, { x: t.x, y: t.y + dy });
  }
  return pts;
}

/**
 * Resource bar shown over a token: fraction and colour like Foundry's (bar 1 from red to green,
 * bar 2 blue).
 * @returns {{pct:number, color:string}|null}
 */
export function barInfo(attr, index = 0) {
  const value = Number(attr?.value), max = Number(attr?.max);
  if (!(max > 0) || !Number.isFinite(value)) return null;
  const pct = Math.min(1, Math.max(0, value / max));
  if (index === 1) return { pct, color: `rgb(${Math.round(0.5 * pct * 255)}, ${Math.round(0.7 * pct * 255)}, ${Math.round((0.5 + pct / 2) * 255)})` };
  return { pct, color: `rgb(${Math.round((1 - pct / 2) * 255)}, ${Math.round(pct * 255)}, 0)` };
}
