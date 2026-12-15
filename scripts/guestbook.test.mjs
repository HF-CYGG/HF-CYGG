import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_GUESTBOOK,
  applyGuestbookEvent,
  normalizeGuestbookState,
  parseGuestbookIssue,
  pickVisitorStarColor,
  renderGuestConstellationSvg,
  renderGuestNotesSvg,
  renderGuestbookDrawerMarkdown,
  sanitizeGuestNote,
} from "./guestbook.mjs";

test("sanitizeGuestNote strips URLs, control chars, and enforces length cap", () => {
  assert.equal(
    sanitizeGuestNote("你好\n世界 https://spam.example/x   很棒"),
    "你好 世界 很棒"
  );
  const longText = "一".repeat(50);
  const capped = sanitizeGuestNote(longText);
  assert.equal(Array.from(capped).length, 40);
  assert.ok(capped.endsWith("…"));
});

test("parseGuestbookIssue distinguishes lamp, note, and unrelated issues", () => {
  assert.deepEqual(parseGuestbookIssue("lamp: 路过点一盏灯"), {
    action: "lamp",
    message: "",
  });
  assert.deepEqual(parseGuestbookIssue("note: 喜欢你的课程表"), {
    action: "note",
    message: "喜欢你的课程表",
  });
  assert.deepEqual(parseGuestbookIssue("bug: something else"), {
    action: "ignore",
    message: "",
  });
});

test("applyGuestbookEvent tracks visitors, deduplicates per author, and caps notes/visitors", () => {
  let state = DEFAULT_GUESTBOOK;

  const r1 = applyGuestbookEvent(state, {
    title: "lamp: 路过",
    author: "alice",
    date: "2026-12-15",
  });
  assert.equal(r1.changed, true);
  assert.equal(r1.state.lampCount, 1);
  assert.equal(r1.state.visitors.length, 1);
  assert.equal(r1.state.visitors[0].kind, "lamp");
  assert.equal(r1.state.notes.length, 0);
  state = r1.state;

  const r2 = applyGuestbookEvent(state, {
    title: "note: 第一条留言",
    author: "alice",
    date: "2026-12-15",
  });
  const r3 = applyGuestbookEvent(r2.state, {
    title: "note: 更新后的留言",
    author: "Alice", // 大小写不同仍视为同一访客，不重复占星位
    date: "2026-12-16",
  });
  assert.equal(r3.state.lampCount, 3);
  assert.equal(r3.state.visitors.length, 1);
  assert.equal(r3.state.visitors[0].visits, 3);
  assert.equal(r3.state.visitors[0].kind, "note");
  assert.equal(r3.state.notes.length, 1);
  assert.equal(r3.state.notes[0].message, "更新后的留言");

  // 验证纸条归档上限为 8、访客星图上限为 60
  let bulk = r3.state;
  for (let i = 0; i < 65; i += 1) {
    bulk = applyGuestbookEvent(bulk, {
      title: i < 12 ? `note: 纸条 ${i}` : "lamp: 点灯",
      author: `visitor_${i}`,
      date: "2026-12-16",
    }).state;
  }
  assert.equal(bulk.notes.length, 8);
  assert.equal(bulk.visitors.length, 60);

  const ignored = applyGuestbookEvent(r3.state, {
    title: "feature request",
    author: "bob",
  });
  assert.equal(ignored.changed, false);
});

test("normalizeGuestbookState backfills visitors from legacy notes-only data", () => {
  const normalized = normalizeGuestbookState({
    lampCount: 2,
    notes: [{ author: "bob", message: "hello", date: "2026-12-15" }],
  });
  assert.equal(normalized.visitors.length, 1);
  assert.equal(normalized.visitors[0].author, "bob");
  assert.equal(normalized.visitors[0].kind, "note");
});

test("renderGuestConstellationSvg renders 3D Taian DEM + OSM roads + MSN wind HUD and escapes XML", () => {
  const emptySvg = renderGuestConstellationSvg(DEFAULT_GUESTBOOK, {
    theme: "dark",
    liveContext: {
      weatherKind: "clear",
      timePeriod: "night",
      solarTerm: "大雪",
      windSpeed: 11,
      windDirection: 90,
    },
  });
  assert.match(emptySvg, /泰安实景风场/);
  assert.match(emptySvg, /泰山 3D 真实高程/);
  assert.match(emptySvg, /class="taian-terrain-relief"/);
  assert.match(emptySvg, /class="taian-roads"/);
  assert.match(emptySvg, /class="msn-wind-hud"/);
  assert.match(emptySvg, /玉皇顶 1545m/);
  assert.match(emptySvg, /东风 11 km\/h/);
  assert.match(emptySvg, /prefers-reduced-motion:\s*reduce/);
  assert.ok(Buffer.byteLength(emptySvg, "utf8") < 120 * 1024);

  const populatedSvg = renderGuestNotesSvg(
    {
      lampCount: 5,
      visitors: [
        { author: "bob", kind: "note", date: "2026-12-15", visits: 2 },
        { author: "carol", kind: "lamp", date: "2026-12-14", visits: 1 },
      ],
      notes: [{ author: "bob", message: "<script> & hi", date: "2026-12-15" }],
    },
    {
      theme: "light",
      liveContext: { weatherKind: "rain", timePeriod: "dusk", solarTerm: "大雪" },
    }
  );

  assert.match(populatedSvg, /共 5 次点灯 · 2 处路过坐标/);
  assert.match(populatedSvg, /data-vortex="note"/);
  assert.match(populatedSvg, /data-vortex="lamp"/);
  assert.match(populatedSvg, /&lt;script&gt; &amp; hi/);
  assert.doesNotMatch(populatedSvg, /<script>/);
  assert.match(populatedSvg, /最近路过：@bob · @carol/);
  assert.ok(Buffer.byteLength(populatedSvg, "utf8") < 130 * 1024);
  assert.equal(
    pickVisitorStarColor("bob", "dark"),
    pickVisitorStarColor("BOB", "dark")
  );
});

test("renderGuestbookDrawerMarkdown formats collapsible summary cleanly", () => {
  const emptyDrawer = renderGuestbookDrawerMarkdown(DEFAULT_GUESTBOOK);
  assert.match(emptyDrawer, /<details>/);
  assert.match(emptyDrawer, /泰安 3D 实景风场与纸条（泰山高程 · 真实路网 · 实时风场）/);
  assert.match(emptyDrawer, /guestbook-constellation-dark\.svg/);

  const activeDrawer = renderGuestbookDrawerMarkdown({
    lampCount: 4,
    visitors: [
      { author: "a", kind: "lamp", date: "2026-12-15", visits: 1 },
      { author: "b", kind: "note", date: "2026-12-15", visits: 3 },
    ],
    notes: [],
  });
  assert.match(activeDrawer, /已点亮 4 盏灯 · 2 处路过/);
});
