import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";

import {
  HERO_CONFIG,
  renderFooterBanner,
  renderHeroBanner,
} from "./hero-banner.mjs";

test("hero banner adopts editorial night-studio palette and optional GitHub profile status", () => {
  const darkSvg = renderHeroBanner({
    theme: "dark",
    profileStatus: "漫漫长夜",
    backgroundDataUri: "data:image/jpeg;base64,AAAA",
  });
  const lightSvg = renderHeroBanner({
    theme: "light",
    backgroundDataUri: "data:image/jpeg;base64,BBBB",
  });

  for (const svg of [darkSvg, lightSvg]) {
    assert.match(svg, /^<svg\b/);
    assert.match(svg, /width="840" height="210"/);
    assert.match(svg, /role="img"/);
    assert.match(svg, /<clipPath id="hero-clip-/);
    assert.match(svg, /<image\b[^>]*preserveAspectRatio="xMidYMid slice"/);
    assert.match(svg, /夜喵cats/);
    assert.match(svg, /@HF-CYGG/);
    assert.doesNotMatch(svg, /status-dot|accent-bar|CHINA · UTC\+8/);
    assert.doesNotMatch(svg, /<foreignObject|<script/);
  }

  assert.match(darkSvg, /漫漫长夜/);
  assert.doesNotMatch(lightSvg, /class="status-text"/);
  assert.match(darkSvg, /#0d1117/);
  assert.match(darkSvg, /#e6a96b/);
  assert.match(lightSvg, /#faf9f5/);
  assert.match(lightSvg, /#c27b3c/);
});

test("footer banner renders closing desk artwork with weather, subline, and guest lamp/note", () => {
  const svg = renderFooterBanner({
    theme: "dark",
    subline: "最近更新于 Y-Link（2026-11-22），近期约 39% 的提交在深夜。",
    weatherNote: "泰安 06:20 · 晴 3°C",
    timePeriod: "night",
    weatherKind: "snow",
    lampCount: 7,
    latestNote: { author: "alice", message: "喜欢你的课程表" },
    backgroundDataUri: "data:image/jpeg;base64,CCCC",
  });

  assert.match(svg, /width="840" height="152"/);
  assert.match(svg, /漫漫长夜，慢慢写代码。/);
  assert.match(svg, /泰安 06:20 · 晴 3°C/);
  assert.match(svg, /class="wx-snow\b/);
  assert.match(svg, /最新纸条 @alice：喜欢你的课程表（已有 7 次点灯）/);
  assert.match(svg, /data:image\/jpeg;base64,CCCC/);

  const zeroLamp = renderFooterBanner({
    theme: "light",
    lampCount: 0,
    weatherNote: "泰安 07:54 · 晴 -5°C",
    solarTerm: "大雪",
    activityState: "resting",
    backgroundDataUri: "data:image/jpeg;base64,DDDD",
  });
  assert.match(zeroLamp, /路过可以点亮这盏灯，或留一句纸条/);
  assert.match(zeroLamp, /泰安 07:54 · 晴 -5°C · 大雪/);
  assert.match(zeroLamp, /data-activity="resting"/);
});

test("hero and footer banners fall back cleanly without background images and escape text", () => {
  const svg = renderHeroBanner({
    theme: "dark",
    profileStatus: "<tag> & ok",
    config: {
      ...HERO_CONFIG,
      name: "Cat <Admin> & Co",
      lines: ["line <1>", "line & 2"],
    },
  });

  assert.match(svg, /class="fallback-bg"/);
  assert.doesNotMatch(svg, /<image\b/);
  assert.match(svg, /Cat &lt;Admin&gt; &amp; Co/);
  assert.match(svg, /&lt;tag&gt; &amp; ok/);
  assert.doesNotMatch(svg, /<Admin>/);
});

test("generated hero and footer assets embed inline JPEG backgrounds", async () => {
  const files = [
    "../assets/generated/hero-banner-dark.svg",
    "../assets/generated/hero-banner-light.svg",
    "../assets/generated/footer-banner-dark.svg",
    "../assets/generated/footer-banner-light.svg",
  ];

  for (const rel of files) {
    const svg = await fs.readFile(new URL(rel, import.meta.url), "utf8");
    assert.match(svg, /href="data:image\/jpeg;base64,[A-Za-z0-9+/=]{100,}"/);
  }
});
