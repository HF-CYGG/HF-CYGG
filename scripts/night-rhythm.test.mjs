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

test("renderNightRhythmSvg renders horizon star-trail curve with real-time celestial dot", () => {
  const fixedNow = new Date("2026-12-14T22:26:00Z"); // 06:26 UTC+8
  const darkSvg = renderNightRhythmSvg(
    [
      { date: "2026-12-14T16:30:00Z" },
      { date: "2026-12-14T16:50:00Z" },
      { date: "2026-12-14T06:00:00Z" },
    ],
    { theme: "dark", now: fixedNow }
  );
  const lightSvg = renderNightRhythmSvg([], { theme: "light", now: fixedNow });

  assert.match(darkSvg, /width="840" height="128"/);
  assert.match(darkSvg, /24h 昼夜星轨/);
  assert.match(darkSvg, /深夜 67%/);
  assert.match(darkSvg, /峰值 00:00/);
  assert.match(darkSvg, /此刻 06:26/);
  assert.match(darkSvg, /06:00 破晓/);
  assert.match(darkSvg, /#e6a96b/);
  assert.match(lightSvg, /#faf9f5/);
  assert.match(lightSvg, /暂无近期提交样本/);
  assert.doesNotMatch(darkSvg, /<script|<foreignObject/);
});
