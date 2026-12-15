import assert from "node:assert/strict";
import test from "node:test";

import {
  buildTaian3dWindPlate,
  createTerrainProjector,
  generateTerrainWindStreams,
  loadTaianGeoData,
  sampleElevation,
} from "./taian-3d-wind.mjs";

test("taian-geo.json contains real Mount Tai DEM elevation and OSM road network", () => {
  const geo = loadTaianGeoData();
  assert.equal(geo.dem.cols, 64);
  assert.equal(geo.dem.rows, 46);
  assert.ok(geo.dem.minElev >= 80 && geo.dem.minElev <= 180);
  assert.ok(geo.dem.maxElev >= 1400 && geo.dem.maxElev <= 1560);
  assert.ok(geo.roads.length >= 200, "should include dense real OSM Taian roads");
  assert.ok(geo.landmarks.some((l) => l.name.includes("玉皇顶")));

  // 验证北侧泰山主峰显著高于南侧泰安平原城区
  const peakElev = sampleElevation(geo.dem, 0.51, 0.69);
  const cityElev = sampleElevation(geo.dem, 0.5, 0.25);
  assert.ok(peakElev > 1200, `expected Mount Tai peak > 1200m, got ${peakElev}`);
  assert.ok(cityElev < 260, `expected Taian urban basin < 260m, got ${cityElev}`);
});

test("createTerrainProjector elevates Mount Tai above Taian city in 3D oblique space", () => {
  const geo = loadTaianGeoData();
  const plate = { x: 18, y: 38, w: 804, h: 288 };
  const { project } = createTerrainProjector(geo.dem, plate);

  const peakPt = project(0.51, 0.69);
  const cityPt = project(0.5, 0.25);
  assert.ok(peakPt.y < cityPt.y - 60, "Mount Tai peak must rise prominently above city basin");
  assert.ok(peakPt.y > plate.y + 10 && cityPt.y < plate.y + plate.h - 5);
});

test("buildTaian3dWindPlate renders 3D terrain, draped OSM roads, MSN wind HUD, and visitor beacons", () => {
  const result = buildTaian3dWindPlate({
    theme: "dark",
    visitors: [
      { author: "lin_chen", kind: "note", date: "2026-12-15", visits: 2 },
      { author: "kuro_dev", kind: "lamp", date: "2026-12-15", visits: 1 },
    ],
    notes: [
      { author: "lin_chen", message: "泰山脚下的夜风很温柔，加油！", date: "2026-12-15" },
    ],
    liveContext: {
      weatherKind: "clear",
      timePeriod: "night",
      solarTerm: "大雪",
      windSpeed: 12,
      windDirection: 90,
    },
  });

  assert.equal(result.stats.slices, 46);
  assert.ok(result.stats.majorRoads > 50);
  assert.ok(result.stats.windStreams >= 24);
  assert.match(result.defs, /<filter id="msn-wind-glow-dark"/);
  assert.match(result.defs, /<filter id="gb-card-shadow-dark"/);
  assert.match(result.markup, /class="taian-terrain-relief"/);
  assert.match(result.markup, /class="taian-roads"/);
  assert.match(result.markup, /class="msn-wind-hud"/);
  assert.match(result.markup, /class="msn-wind-tail"/);
  assert.match(result.markup, /class="msn-wind-body"/);
  assert.match(result.markup, /class="msn-wind-head"/);
  assert.match(result.markup, /玉皇顶 1545m/);
  assert.match(result.markup, /岱庙/);
  assert.match(result.markup, /天平湖/);
  assert.match(result.markup, /东风 12 km\/h/);
  assert.match(result.markup, /data-vortex="note"/);
  assert.match(result.markup, /data-vortex="lamp"/);
  assert.match(result.markup, /class="gb-hover-tag"/);
  assert.match(result.markup, /class="gb-note-card"/);
  assert.match(result.markup, /@lin_chen/);
  assert.match(result.markup, /泰山脚下的夜风很温柔，加油！/);
  assert.match(result.css, /\.gb-vortex-core:hover \.gb-hover-tag/);
  assert.match(result.css, /\.gb-vortex-core:focus \.gb-note-card/);
  assert.match(result.css, /prefers-reduced-motion:\s*reduce/);

  const windCheck = generateTerrainWindStreams({
    dem: loadTaianGeoData().dem,
    windSpeed: 20,
    windDirection: 180,
  });
  assert.equal(windCheck.windLabel, "南风");
  assert.ok(windCheck.rawLines.length >= 24);
});
