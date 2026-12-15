import assert from "node:assert/strict";
import test from "node:test";

import {
  MOON_PHASE_PRESETS,
  SOLAR_TERMS,
  buildMoonPhaseGeometry,
  classifyMoonPhase,
  computeMoonPhase,
  computeSolarTerm,
  computeSunTimes,
  resolveSunTimes,
} from "./almanac.mjs";

test("computeSolarTerm accurately resolves major Chinese solar terms across seasons", () => {
  // 2026-12-15 处于大雪（约 12 月 7 日）与冬至（约 12 月 22 日）之间
  const dec15 = computeSolarTerm(new Date("2026-12-15T00:15:00Z"));
  assert.equal(dec15.name, "大雪");
  assert.equal(dec15.isTermDay, false);

  // 2026-12-22 北京时间恰逢冬至交节（UTC 2026-12-21 20:50 = CST 2026-12-22 04:50）
  const solstice = computeSolarTerm(new Date("2026-12-22T02:00:00Z"));
  assert.equal(solstice.name, "冬至");
  assert.equal(solstice.isTermDay, true);

  // 2026-06-21 夏至、2026-04-05 清明
  assert.equal(computeSolarTerm(new Date("2026-06-21T12:00:00Z")).name, "夏至");
  assert.equal(computeSolarTerm(new Date("2026-04-05T06:00:00Z")).name, "清明");
  assert.equal(SOLAR_TERMS.length, 24);
});

test("computeMoonPhase resolves known lunar milestones and supports phaseOverride", () => {
  // 已知精确朔日：2000-01-06T18:14:00Z 为新月
  const epochNew = computeMoonPhase(new Date("2000-01-06T18:14:00Z"));
  assert.equal(epochNew.key, "new");
  assert.equal(epochNew.label, "新月");
  assert.ok(epochNew.illumination < 0.02);

  // 2026-03-03 月全食满月日
  const fullMoon = computeMoonPhase(new Date("2026-03-03T11:33:00Z"));
  assert.equal(fullMoon.key, "full");
  assert.equal(fullMoon.label, "满月");
  assert.ok(fullMoon.illumination > 0.98);

  for (const preset of MOON_PHASE_PRESETS) {
    const m = computeMoonPhase(new Date("2026-12-15T15:00:00Z"), {
      phaseOverride: preset.phase,
    });
    assert.equal(m.key, preset.key);
    assert.equal(m.label, preset.label);
  }
});

test("classifyMoonPhase and buildMoonPhaseGeometry handle all 8 phases cleanly", () => {
  assert.equal(classifyMoonPhase(0.99).key, "new");
  assert.equal(classifyMoonPhase(0.25).key, "first-quarter");
  assert.equal(classifyMoonPhase(0.75).key, "last-quarter");

  const newGeo = buildMoonPhaseGeometry({ cx: 100, cy: 80, r: 4.8, phase: 0.0 });
  assert.equal(newGeo.kind, "new");
  assert.equal(newGeo.litPath, "");

  const fullGeo = buildMoonPhaseGeometry({ cx: 100, cy: 80, r: 4.8, phase: 0.5 });
  assert.equal(fullGeo.kind, "full");
  assert.equal(fullGeo.litPath, "");

  const crescentGeo = buildMoonPhaseGeometry({ cx: 100, cy: 80, r: 4.8, phase: 0.125 });
  assert.equal(crescentGeo.kind, "phase");
  assert.match(crescentGeo.litPath, /^M 100\.00 75\.20 A 4\.80 4\.80 0 0 1 100\.00 84\.80 A /);

  const quarterGeo = buildMoonPhaseGeometry({ cx: 100, cy: 80, r: 4.8, phase: 0.25 });
  assert.equal(quarterGeo.kind, "phase");
  assert.match(quarterGeo.litPath, /L 100\.00 75\.20 Z$/);
});

test("computeSunTimes and resolveSunTimes compute real Taian sunrise/noon/sunset and prefer live data", () => {
  // 泰安冬至前后（2026-12-15）：日出约 07:13、正午约 12:07、日落约 17:01
  const winter = computeSunTimes(new Date("2026-12-15T04:00:00Z"));
  assert.ok(winter.sunriseHour > 7.1 && winter.sunriseHour < 7.35, `winter sunrise=${winter.sunrise}`);
  assert.ok(winter.solarNoonHour > 12.0 && winter.solarNoonHour < 12.25, `winter noon=${winter.solarNoon}`);
  assert.ok(winter.sunsetHour > 16.9 && winter.sunsetHour < 17.2, `winter sunset=${winter.sunset}`);
  assert.equal(winter.source, "astronomy");

  // 泰安夏至（2026-06-21）：日出约 04:53、日落约 19:33
  const summer = computeSunTimes(new Date("2026-06-21T04:00:00Z"));
  assert.ok(summer.sunriseHour > 4.7 && summer.sunriseHour < 5.1, `summer sunrise=${summer.sunrise}`);
  assert.ok(summer.sunsetHour > 19.3 && summer.sunsetHour < 19.7, `summer sunset=${summer.sunset}`);

  // 传入实时 Open-Meteo 日出日落时优先采用实时值
  const live = resolveSunTimes({
    now: new Date("2026-12-15T04:00:00Z"),
    sunrise: "2026-12-15T07:14",
    sunset: "2026-12-15T17:02",
  });
  assert.equal(live.source, "live");
  assert.equal(live.sunrise, "07:14");
  assert.equal(live.solarNoon, "12:08");
  assert.equal(live.sunset, "17:02");
});
