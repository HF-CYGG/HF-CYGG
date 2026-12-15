import assert from "node:assert/strict";
import test from "node:test";

import {
  computeHourlyDistribution,
  isNightHour,
  renderNightRhythmSvg,
} from "./night-rhythm.mjs";

test("computeHourlyDistribution groups commits by UTC+8 hour, peak hour, and night ratio", () => {
  assert.equal(isNightHour(22), true);
  assert.equal(isNightHour(2), true);
  assert.equal(isNightHour(5), false);
  assert.equal(isNightHour(14), false);

  const dist = computeHourlyDistribution([
    { date: "2026-12-14T16:30:00Z" }, // 00:30 UTC+8 (深夜)
    { date: "2026-12-14T16:45:00Z" }, // 00:45 UTC+8 (深夜)
    { date: "2026-12-14T06:00:00Z" }, // 14:00 UTC+8 (白天)
    { date: "invalid-date" },
  ]);

  assert.equal(dist.total, 3);
  assert.equal(dist.nightTotal, 2);
  assert.equal(dist.nightRatio, 67);
  assert.equal(dist.peakHour, 0);
  assert.equal(dist.peakCount, 2);
});

test("renderNightRhythmSvg renders horizon star-trail curve with real-time celestial marker and period linkage", () => {
  const fixedDawn = new Date("2026-12-14T23:16:00Z"); // 07:16 UTC+8（冬季泰安日出时刻）
  const darkSvg = renderNightRhythmSvg(
    [
      { date: "2026-12-14T16:30:00Z" },
      { date: "2026-12-14T16:50:00Z" },
      { date: "2026-12-14T06:00:00Z" },
    ],
    {
      theme: "dark",
      now: fixedDawn,
      timePeriod: "dawn",
      weatherKind: "clear",
      weatherNote: "泰安 07:16 · 晴 -5°C",
      sunrise: "07:14",
      sunset: "17:02",
    }
  );
  const lightSvg = renderNightRhythmSvg([], {
    theme: "light",
    now: fixedDawn,
    timePeriod: "dawn",
    weatherKind: "fog",
  });

  assert.match(darkSvg, /width="840" height="158"/);
  assert.match(darkSvg, /24h 昼夜星轨/);
  assert.match(darkSvg, /近期提交时段分布 · UTC\+8/);
  assert.match(darkSvg, /深夜 67% · 峰值 00:00 · 破晓 · 晴/);
  assert.match(darkSvg, /此刻 07:16/);
  assert.match(darkSvg, /07:14 日出/);
  assert.match(darkSvg, /12:08 正午/);
  assert.match(darkSvg, /17:02 日落/);
  assert.match(darkSvg, /#e6a96b/);
  assert.match(darkSvg, /class="rhythm-stars"/);
  assert.match(darkSvg, /class="rhythm-curve-stroke"/);
  assert.match(darkSvg, /prefers-reduced-motion:\s*reduce/);
  assert.match(lightSvg, /#faf9f5/);
  assert.match(lightSvg, /class="rhythm-wx-fog"/);
  assert.match(lightSvg, /暂无近期提交样本/);
  assert.match(lightSvg, /07:1[2-5] 日出/);
  assert.doesNotMatch(darkSvg, /<script|<foreignObject/);
});

test("renderNightRhythmSvg links live weather layers (rain/snow/cloudy) and real moon phases at night", () => {
  const fixedNight = new Date("2026-12-14T17:40:00Z"); // 01:40 UTC+8
  const rainNight = renderNightRhythmSvg(
    [{ date: "2026-12-14T16:30:00Z" }],
    {
      theme: "dark",
      now: fixedNight,
      timePeriod: "night",
      weatherKind: "rain",
      weatherNote: "泰安 01:40 · 小雨 4°C <script>",
      moonPhaseOverride: 0.125, // 蛾眉月
    }
  );
  const fullMoonNight = renderNightRhythmSvg(
    [{ date: "2026-12-14T16:30:00Z" }],
    {
      theme: "dark",
      now: fixedNight,
      timePeriod: "night",
      weatherKind: "clear",
      moonPhaseOverride: 0.5, // 满月
    }
  );
  const newMoonNight = renderNightRhythmSvg([], {
    theme: "light",
    now: fixedNight,
    timePeriod: "night",
    weatherKind: "clear",
    moonPhaseOverride: 0.0, // 新月
  });
  const snowDusk = renderNightRhythmSvg(
    [{ date: "2026-12-14T06:30:00Z" }], // 14:30 UTC+8（真实白昼日照内）
    {
      theme: "dark",
      now: new Date("2026-12-15T09:05:00Z"), // 17:05 UTC+8
      timePeriod: "dusk",
      weatherKind: "snow",
      sunrise: "07:14",
      sunset: "17:02",
    }
  );
  const cloudyDay = renderNightRhythmSvg([], {
    theme: "light",
    now: new Date("2026-12-15T06:20:00Z"),
    timePeriod: "day",
    weatherKind: "cloudy",
  });

  assert.match(rainNight, /class="rhythm-wx-rain"/);
  assert.match(rainNight, /class="rhythm-ripple"/);
  assert.match(rainNight, /data-moon-phase="waxing-crescent"/);
  assert.match(rainNight, /class="rhythm-moon-lit"[^>]*fill="#74b3ff"/);
  assert.match(rainNight, /<stop offset="0%" stop-color="#74b3ff" \/>/);
  assert.match(rainNight, /<stop offset="[0-9.]+%" stop-color="#e6a96b" \/>/);
  assert.match(rainNight, /蛾眉月/);
  assert.doesNotMatch(rainNight, /<script>/);
  assert.match(fullMoonNight, /data-moon-phase="full"/);
  assert.match(fullMoonNight, /满月/);
  assert.match(newMoonNight, /data-moon-phase="new"/);
  assert.match(newMoonNight, /新月/);
  assert.match(snowDusk, /class="rhythm-wx-snow"/);
  assert.match(snowDusk, /黄昏/);
  assert.match(snowDusk, /class="peak-label"[^>]*fill="#e6a96b"/);
  assert.match(cloudyDay, /class="rhythm-wx-cloudy"/);
  assert.match(cloudyDay, /白昼/);
});
