import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  classifyWeatherKind,
  renderWeatherOverlay,
  resolveSceneAsset,
  resolveTimePeriod,
} from "./scene-engine.mjs";

test("resolveTimePeriod maps UTC timestamps to Beijing dawn/day/dusk/night", () => {
  assert.equal(resolveTimePeriod(new Date("2026-12-14T22:15:00Z")), "dawn");  // 06:15 UTC+8
  assert.equal(resolveTimePeriod(new Date("2026-12-15T05:00:00Z")), "day");   // 13:00 UTC+8
  assert.equal(resolveTimePeriod(new Date("2026-12-15T10:30:00Z")), "dusk");  // 18:30 UTC+8
  assert.equal(resolveTimePeriod(new Date("2026-12-15T15:00:00Z")), "night"); // 23:00 UTC+8

  // 按泰安冬季真实日出（07:14）/日落（17:02）动态划分
  const winterSun = { sunriseHour: 7.2333, sunsetHour: 17.0333 };
  assert.equal(resolveTimePeriod(new Date("2026-12-14T23:15:00Z"), winterSun), "dawn");  // 07:15 UTC+8
  assert.equal(resolveTimePeriod(new Date("2026-12-15T09:10:00Z"), winterSun), "dusk");  // 17:10 UTC+8
  assert.equal(resolveTimePeriod(new Date("2026-12-15T10:30:00Z"), winterSun), "night"); // 18:30 UTC+8（冬季日落后已入夜）
});

test("classifyWeatherKind maps WMO codes into 5 visual weather layers", () => {
  assert.equal(classifyWeatherKind(0), "clear");
  assert.equal(classifyWeatherKind(3), "cloudy");
  assert.equal(classifyWeatherKind(45), "fog");
  assert.equal(classifyWeatherKind(61), "rain");
  assert.equal(classifyWeatherKind(73), "snow");
  assert.equal(classifyWeatherKind(95), "rain");
});

test("renderWeatherOverlay outputs clipped animations with reduced-motion fallback", () => {
  const rain = renderWeatherOverlay({ slot: "hero", timePeriod: "night", weatherKind: "rain" });
  const snow = renderWeatherOverlay({ slot: "footer", timePeriod: "night", weatherKind: "snow" });
  const duskFallback = renderWeatherOverlay({
    slot: "hero",
    timePeriod: "dusk",
    weatherKind: "clear",
    hasDedicatedPeriodArt: false,
  });
  const duskDedicated = renderWeatherOverlay({
    slot: "hero",
    timePeriod: "dusk",
    weatherKind: "clear",
    hasDedicatedPeriodArt: true,
  });

  assert.match(rain.markup, /class="wx-rain wx-rain-far"/);
  assert.match(rain.markup, /class="wx-rain wx-rain-mid"/);
  assert.match(rain.markup, /class="wx-rivulet"/);
  assert.match(rain.markup, /animation-delay:-/);
  assert.match(rain.css, /prefers-reduced-motion: reduce/);
  assert.match(snow.markup, /class="wx-snow wx-snow-far"/);
  assert.match(snow.markup, /class="wx-snow wx-snow-bokeh"/);
  assert.match(snow.defs, /feGaussianBlur/);
  assert.match(snow.markup, /class="wx-steam /);
  assert.match(snow.markup, /class="wx-lamp"/);
  assert.match(duskFallback.defs, /dusk-tint-hero/);
  assert.match(duskFallback.markup, /x="0" y="0" width="840"/);
  assert.doesNotMatch(duskFallback.markup, /x="460"/);
  assert.doesNotMatch(duskDedicated.defs, /dusk-tint-hero/);

  const dawnRain = renderWeatherOverlay({
    slot: "hero",
    timePeriod: "dawn",
    weatherKind: "rain",
    hasDedicatedPeriodArt: false,
    hasDedicatedWeatherArt: true,
  });
  const dayRain = renderWeatherOverlay({
    slot: "hero",
    timePeriod: "day",
    weatherKind: "rain",
    hasDedicatedPeriodArt: true,
    hasDedicatedWeatherArt: true,
  });
  assert.match(dawnRain.defs, /dawn-tint-hero/);
  assert.doesNotMatch(dayRain.defs, /dawn-tint-hero/);

  // 提交脉搏联动茶杯热气与台灯光晕：resting 仍保留一丝极淡余温，warm 更明朗
  const warmFooter = renderWeatherOverlay({
    slot: "footer",
    timePeriod: "night",
    weatherKind: "clear",
    activityState: "warm",
  });
  const restingFooter = renderWeatherOverlay({
    slot: "footer",
    timePeriod: "night",
    weatherKind: "clear",
    activityState: "resting",
  });
  assert.match(warmFooter.markup, /data-activity="warm"/);
  assert.match(warmFooter.markup, /r="43"/);
  assert.match(restingFooter.markup, /data-activity="resting"/);
  assert.match(restingFooter.markup, /class="wx-steam /);
  assert.match(restingFooter.markup, /r="30"/);
});

test("resolveSceneAsset prioritizes exact period+weather > bucket+weather > period > base", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "hf-cygg-scenes-"));
  const scenesDir = path.join(tmpDir, "scenes");
  await fs.mkdir(scenesDir, { recursive: true });
  try {
    await fs.writeFile(path.join(tmpDir, "hero-bg-dark.jpg"), "base-dark");
    await fs.writeFile(path.join(tmpDir, "hero-bg-light.jpg"), "base-light");
    await fs.writeFile(path.join(scenesDir, "hero-dusk.jpg"), "dusk-art");
    await fs.writeFile(path.join(scenesDir, "hero-night-rain.jpg"), "night-rain-art");
    await fs.writeFile(path.join(scenesDir, "hero-dusk-snow.jpg"), "dusk-snow-art");

    const exact = await resolveSceneAsset(tmpDir, "hero", {
      timePeriod: "dusk",
      weatherKind: "snow",
    });
    assert.equal(exact.matchedName, "hero-dusk-snow.jpg");
    assert.equal(exact.hasDedicatedPeriodArt, true);
    assert.equal(exact.hasDedicatedWeatherArt, true);

    const bucket = await resolveSceneAsset(tmpDir, "hero", {
      timePeriod: "dusk",
      weatherKind: "rain",
    });
    assert.equal(bucket.matchedName, "hero-night-rain.jpg");
    assert.equal(bucket.hasDedicatedWeatherArt, true);

    const period = await resolveSceneAsset(tmpDir, "hero", {
      timePeriod: "dusk",
      weatherKind: "clear",
    });
    assert.equal(period.matchedName, "hero-dusk.jpg");
    assert.equal(period.hasDedicatedPeriodArt, true);
    assert.equal(period.hasDedicatedWeatherArt, false);

    const fallback = await resolveSceneAsset(tmpDir, "hero", {
      timePeriod: "day",
      weatherKind: "clear",
    });
    assert.equal(fallback.matchedName, "hero-bg-light.jpg");
    assert.equal(fallback.hasDedicatedPeriodArt, false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
