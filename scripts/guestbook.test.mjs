import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_GUESTBOOK,
  applyGuestbookEvent,
  parseGuestbookIssue,
  renderGuestNotesSvg,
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

test("applyGuestbookEvent increments lamp count, deduplicates per author, and caps notes at 3", () => {
  let state = DEFAULT_GUESTBOOK;

  const r1 = applyGuestbookEvent(state, {
    title: "lamp: 路过",
    author: "alice",
    date: "2026-12-15",
  });
  assert.equal(r1.changed, true);
  assert.equal(r1.state.lampCount, 1);
  assert.equal(r1.state.notes.length, 0);
  state = r1.state;

  const r2 = applyGuestbookEvent(state, {
    title: "note: 第一条留言",
    author: "alice",
    date: "2026-12-15",
  });
  const r3 = applyGuestbookEvent(r2.state, {
    title: "note: 更新后的留言",
    author: "alice",
    date: "2026-12-16",
  });
  assert.equal(r3.state.lampCount, 3);
  assert.equal(r3.state.notes.length, 1);
  assert.equal(r3.state.notes[0].message, "更新后的留言");

  const ignored = applyGuestbookEvent(r3.state, {
    title: "feature request",
    author: "bob",
  });
  assert.equal(ignored.changed, false);
});

test("renderGuestNotesSvg escapes author and message safely", () => {
  const svg = renderGuestNotesSvg({
    lampCount: 2,
    notes: [{ author: "bob", message: "<script> & hi", date: "2026-12-15" }],
  });
  assert.match(svg, /&lt;script&gt; &amp; hi/);
  assert.doesNotMatch(svg, /<script>/);
});
