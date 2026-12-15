import assert from "node:assert/strict";
import test from "node:test";

import {
  describeWeatherCode,
  describeWindDirection,
  fetchLatestReleaseTag,
  fetchProfileStatus,
  fetchTaianWeather,
  formatCstTime,
  formatWeatherNote,
} from "./live-context.mjs";

test("weather code mapping and CST formatting work accurately", () => {
  assert.equal(describeWeatherCode(0), "晴");
  assert.equal(describeWeatherCode(61), "小雨");
  assert.equal(describeWeatherCode(95), "雷阵雨");
  assert.equal(formatCstTime(new Date("2026-12-14T22:15:00Z")), "06:15");
  assert.equal(
    formatWeatherNote(
      { temperature: 3.4, code: 0, label: "晴" },
      new Date("2026-12-14T18:05:00Z")
    ),
    "泰安 02:05 · 晴 3°C"
  );
  assert.equal(
    formatWeatherNote(null, new Date("2026-12-14T18:05:00Z")),
    "泰安 02:05"
  );
  assert.equal(describeWindDirection(0), "北风");
  assert.equal(describeWindDirection(90), "东风");
  assert.equal(describeWindDirection(225), "西南风");
  assert.equal(describeWindDirection(null), "微风");
});

test("live fetch helpers degrade cleanly on errors or missing token", async () => {
  const failingFetch = async () => {
    throw new Error("network down");
  };
  assert.equal(await fetchTaianWeather(failingFetch), null);
  assert.equal(await fetchProfileStatus("HF-CYGG", "", failingFetch), null);
  assert.equal(
    await fetchLatestReleaseTag("HF-CYGG/Dawn-Course", {}, failingFetch),
    null
  );

  const mockReleaseFetch = async () => ({
    ok: true,
    json: async () => ({ tag_name: "v1.0.6.1" }),
  });
  assert.equal(
    await fetchLatestReleaseTag("HF-CYGG/Dawn-Course", {}, mockReleaseFetch),
    "v1.0.6.1"
  );

  // 兼容固定 release 标签（如 LumaSR），从标题提取真实版本号
  const fixedTagFetch = async () => ({
    ok: true,
    json: async () => ({ tag_name: "release", name: "LumaSR v0.3.3" }),
  });
  assert.equal(
    await fetchLatestReleaseTag("HF-CYGG/LumaSR", {}, fixedTagFetch),
    "v0.3.3"
  );

  const mockWeatherFetch = async () => ({
    ok: true,
    json: async () => ({
      current: {
        temperature_2m: -4.6,
        weather_code: 0,
        is_day: 0,
        wind_speed_10m: 11.4,
        wind_direction_10m: 85,
      },
      daily: {
        sunrise: ["2026-12-15T07:14"],
        sunset: ["2026-12-15T17:02"],
      },
    }),
  });
  const liveWeather = await fetchTaianWeather(mockWeatherFetch);
  assert.equal(liveWeather.windSpeed, 11.4);
  assert.equal(liveWeather.windDirection, 85);
  assert.equal(liveWeather.sunrise, "07:14");
  assert.equal(liveWeather.sunset, "17:02");

  const mockStatusFetch = async () => ({
    ok: true,
    json: async () => ({ data: { user: { status: { message: "漫漫长夜" } } } }),
  });
  assert.equal(
    await fetchProfileStatus("HF-CYGG", "token-stub", mockStatusFetch),
    "漫漫长夜"
  );
});
