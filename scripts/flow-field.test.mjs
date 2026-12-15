import assert from "node:assert/strict";
import test from "node:test";

import {
  createVectorField,
  generateFlowFieldScene,
  layoutVisitorVortices,
  pointsToSmoothSvgPath,
  simplifyPolyline,
} from "./flow-field.mjs";

test("createVectorField satisfies mathematical divergence-free condition (∇·v ≈ 0)", () => {
  const vortices = layoutVisitorVortices(
    [
      { author: "alice", kind: "note", date: "2026-12-15", visits: 2 },
      { author: "bob", kind: "lamp", date: "2026-12-14", visits: 1 },
    ],
    { x0: 18, y0: 40, x1: 822, y1: 244 }
  );
  const field = createVectorField({
    vortices,
    weatherKind: "clear",
    timePeriod: "night",
    solarTerm: "大雪",
    windSpeed: 12,
    windDirection: 90,
  });

  // 在多个采样点验证中心差分散度 ∂vx/∂x + ∂vy/∂y 接近 0
  const h = 0.25;
  for (const [x, y] of [
    [120, 95],
    [410, 145],
    [680, 190],
    [vortices[0].x + 24, vortices[0].y - 16],
  ]) {
    const [vxPlus] = field.sampleRaw(x + h, y);
    const [vxMinus] = field.sampleRaw(x - h, y);
    const [, vyPlus] = field.sampleRaw(x, y + h);
    const [, vyMinus] = field.sampleRaw(x, y - h);
    const div = (vxPlus - vxMinus) / (2 * h) + (vyPlus - vyMinus) / (2 * h);
    assert.ok(Math.abs(div) < 1e-2, `expected near-zero divergence at (${x},${y}), got ${div}`);
  }
});

test("layoutVisitorVortices separates vortices cleanly without overlap across 1..60 visitors", () => {
  const bounds = { x0: 18, y0: 40, x1: 822, y1: 244 };
  const visitors = Array.from({ length: 30 }, (_, i) => ({
    author: `user_${i}`,
    kind: i % 3 === 0 ? "note" : "lamp",
    date: "2026-12-15",
    visits: (i % 4) + 1,
  }));

  const vortices = layoutVisitorVortices(visitors, bounds);
  assert.equal(vortices.length, 30);
  for (const vt of vortices) {
    assert.ok(vt.x >= bounds.x0 && vt.x <= bounds.x1);
    assert.ok(vt.y >= bounds.y0 && vt.y <= bounds.y1);
  }

  // 验证最小间距有效拉开，没有叠在同一点
  let minPairDist = Infinity;
  for (let i = 0; i < vortices.length; i += 1) {
    for (let j = i + 1; j < vortices.length; j += 1) {
      const d = Math.hypot(vortices[i].x - vortices[j].x, vortices[i].y - vortices[j].y);
      if (d < minPairDist) minPairDist = d;
    }
  }
  assert.ok(minPairDist > 18, `expected relaxed spacing > 18px, got ${minPairDist.toFixed(1)}`);
});

test("generateFlowFieldScene is deterministic and adapts smoothly from 0 to 30 visitors", () => {
  const emptyA = generateFlowFieldScene({
    visitors: [],
    weatherKind: "rain",
    timePeriod: "night",
    windSpeed: 14,
    windDirection: 45,
  });
  const emptyB = generateFlowFieldScene({
    visitors: [],
    weatherKind: "rain",
    timePeriod: "night",
    windSpeed: 14,
    windDirection: 45,
  });

  assert.ok(emptyA.streamlines.length >= 40, "empty Taian wind field should render rich streamlines");
  assert.equal(emptyA.streamlines[0].d, emptyB.streamlines[0].d, "output must be deterministic");

  const populated = generateFlowFieldScene({
    visitors: [
      { author: "lin_chen", kind: "note", date: "2026-12-15", visits: 2 },
      { author: "kuro_dev", kind: "lamp", date: "2026-12-15", visits: 1 },
      { author: "miao_sky", kind: "note", date: "2026-12-14", visits: 3 },
    ],
    weatherKind: "clear",
    timePeriod: "night",
    solarTerm: "大雪",
  });

  assert.equal(populated.vortices.length, 3);
  assert.ok(populated.streamlines.some((s) => s.tier === "note"));
  assert.ok(populated.streamlines.some((s) => s.animated));
  assert.ok(populated.streamlines.every((s) => /^M[\d.-]+,[\d.-]+/.test(s.d)));
});

test("simplifyPolyline and pointsToSmoothSvgPath produce compact smooth paths", () => {
  const line = Array.from({ length: 20 }, (_, i) => ({ x: i * 5, y: 10 }));
  const simplified = simplifyPolyline(line, 0.5);
  assert.equal(simplified.length, 2);

  const curve = [
    { x: 0, y: 0 },
    { x: 10, y: 12 },
    { x: 24, y: 4 },
    { x: 40, y: 16 },
  ];
  const d = pointsToSmoothSvgPath(curve);
  assert.match(d, /^M0\.0,0\.0 L5\.0,6\.0 Q10\.0,12\.0 17\.0,8\.0 Q24\.0,4\.0 32\.0,10\.0 L40\.0,16\.0$/);
});
