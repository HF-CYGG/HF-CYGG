import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { writeHeroBanners } from "./hero-banner.mjs";
import {
  CARD_RADIUS,
  FONT_MONO,
  FONT_SANS,
  THEME_TOKENS,
  escapeXml,
} from "./theme-tokens.mjs";

const MAX_NOTE_LENGTH = 40;
const MAX_VISIBLE_NOTES = 3;

export const DEFAULT_GUESTBOOK = {
  lampCount: 0,
  notes: [],
};

/**
 * 清洗访客纸条文本：移除控制字符、换行与外链 URL，防止垃圾广告与版面溢出。
 */
export function sanitizeGuestNote(rawText) {
  const cleaned = String(rawText ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  const chars = Array.from(cleaned);
  if (chars.length === 0) {
    return "";
  }
  if (chars.length <= MAX_NOTE_LENGTH) {
    return cleaned;
  }
  return `${chars.slice(0, MAX_NOTE_LENGTH - 1).join("").trimEnd()}…`;
}

/**
 * 解析 Issue 标题指令：
 * - `lamp:` 或 `lamp：` -> 为书桌台灯计数 +1
 * - `note: <短句>` -> 计数 +1 并记录一条短纸条（同一作者保留最新 1 条）
 */
export function parseGuestbookIssue(title) {
  const text = String(title ?? "").trim();
  const noteMatch = text.match(/^note\s*[:：]\s*(.*)$/i);
  if (noteMatch) {
    return {
      action: "note",
      message: sanitizeGuestNote(noteMatch[1]),
    };
  }

  if (/^lamp(?:\s*[:：].*)?$/i.test(text)) {
    return {
      action: "lamp",
      message: "",
    };
  }

  return { action: "ignore", message: "" };
}

/**
 * 将一次合法的访客互动应用到 guestbook 状态（纯函数，便于单测）。
 */
export function applyGuestbookEvent(
  state = DEFAULT_GUESTBOOK,
  { title, author, date = new Date().toISOString().slice(0, 10) } = {}
) {
  const parsed = parseGuestbookIssue(title);
  if (parsed.action === "ignore") {
    return { changed: false, action: "ignore", state };
  }

  const safeAuthor = String(author ?? "guest")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 39) || "guest";

  const nextLampCount = Math.max(0, Number(state?.lampCount) || 0) + 1;
  let nextNotes = Array.isArray(state?.notes) ? [...state.notes] : [];

  if (parsed.action === "note" && parsed.message) {
    // 同一访客只保留最新一条，避免刷屏
    nextNotes = nextNotes.filter(
      (item) => String(item.author).toLowerCase() !== safeAuthor.toLowerCase()
    );
    nextNotes.unshift({
      author: safeAuthor,
      message: parsed.message,
      date: String(date).slice(0, 10),
    });
    nextNotes = nextNotes.slice(0, MAX_VISIBLE_NOTES);
  }

  return {
    changed: true,
    action: parsed.action,
    message: parsed.message,
    state: {
      lampCount: nextLampCount,
      notes: nextNotes,
    },
  };
}

/**
 * 读取本地 guestbook.json，若缺失或损坏则安全降级为初始空状态。
 */
export async function loadGuestbook(filePath) {
  const target =
    filePath ??
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../assets/guestbook.json"
    );

  try {
    const raw = await fs.readFile(target, "utf8");
    const parsed = JSON.parse(raw);
    return {
      lampCount: Math.max(0, Number(parsed?.lampCount) || 0),
      notes: Array.isArray(parsed?.notes) ? parsed.notes.slice(0, MAX_VISIBLE_NOTES) : [],
    };
  } catch {
    return { ...DEFAULT_GUESTBOOK, notes: [] };
  }
}

/**
 * 渲染极简纸条汇总卡片（仅在已有留言或需要单独展示时使用）。
 */
export function renderGuestNotesSvg(state = DEFAULT_GUESTBOOK, { theme = "dark" } = {}) {
  const isDark = theme !== "light";
  const palette = isDark ? THEME_TOKENS.dark : THEME_TOKENS.light;
  const notes = Array.isArray(state?.notes) ? state.notes.slice(0, MAX_VISIBLE_NOTES) : [];
  const height = notes.length === 0 ? 54 : 46 + notes.length * 28;

  const rows =
    notes.length === 0
      ? `<text class="muted" x="24" y="32">桌上还没收到纸条，点击下方链接可以留一句话或点亮一次台灯。</text>`
      : notes
          .map((item, idx) => {
            const y = 52 + idx * 28;
            return `<text class="author" x="24" y="${y}">@${escapeXml(item.author)}</text>
  <text class="body" x="150" y="${y}">${escapeXml(item.message)}</text>
  <text class="meta" x="816" y="${y}" text-anchor="end">${escapeXml(item.date)}</text>`;
          })
          .join("\n  ");

  const header =
    notes.length === 0
      ? ""
      : `<text class="heading" x="24" y="26">桌边纸条</text>
  <text class="meta" x="816" y="26" text-anchor="end">最近 ${notes.length} 条</text>
  <line x1="24" y1="35" x2="816" y2="35" stroke="${palette.divider}" stroke-width="1" />`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="${height}" viewBox="0 0 840 ${height}" role="img" aria-label="访客留下的短纸条">
  <style>
    .card { fill: ${palette.cardBg}; stroke: ${palette.border}; }
    .heading { fill: ${palette.title}; font: 600 12.5px ${FONT_SANS}; }
    .author { fill: ${palette.warm}; font: 600 11px ${FONT_MONO}; }
    .body { fill: ${palette.body}; font: 400 12px ${FONT_SANS}; }
    .muted { fill: ${palette.muted}; font: 400 11.5px ${FONT_SANS}; }
    .meta { fill: ${palette.muted}; font: 400 10.5px ${FONT_MONO}; }
  </style>
  <rect class="card" x="0.5" y="0.5" width="839" height="${height - 1}" rx="${CARD_RADIUS}" />
  ${header}
  ${rows}
</svg>
`;
}

/**
 * CLI 入口：由 `.github/workflows/guestbook-lamp.yml` 在收到 Issue 时调用。
 * 所有不可信 Issue 输入均经环境变量读取，避免 Shell 表达式注入。
 */
async function main() {
  const title = process.env.ISSUE_TITLE ?? "";
  const author = process.env.ISSUE_AUTHOR ?? "";
  const date = new Date().toISOString().slice(0, 10);

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const guestbookPath = path.resolve(scriptDir, "../assets/guestbook.json");
  const current = await loadGuestbook(guestbookPath);
  const result = applyGuestbookEvent(current, { title, author, date });

  if (!result.changed) {
    console.log("Ignored non-guestbook issue.");
    return;
  }

  await fs.writeFile(
    guestbookPath,
    `${JSON.stringify(result.state, null, 2)}\n`,
    "utf8"
  );
  await writeHeroBanners({
    lampCount: result.state.lampCount,
    latestNote: result.state.notes[0] ?? null,
  });

  console.log(
    `Updated guestbook: action=${result.action}, lampCount=${result.state.lampCount}`
  );
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
const modulePath = fileURLToPath(import.meta.url);
if (invokedPath && invokedPath.toLowerCase() === modulePath.toLowerCase()) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
