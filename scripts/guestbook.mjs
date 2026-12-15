import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { hashSeed } from "./flow-field.mjs";
import { writeHeroBanners } from "./hero-banner.mjs";
import { buildTaian3dWindPlate } from "./taian-3d-wind.mjs";
import {
  CARD_RADIUS,
  FONT_MONO,
  FONT_SANS,
  THEME_TOKENS,
  escapeXml,
} from "./theme-tokens.mjs";

const MAX_NOTE_LENGTH = 40;
const MAX_STORED_NOTES = 8;
const MAX_VISIBLE_NOTES = 6;
const MAX_VISITORS = 60;

// 暗夜编辑室专属星光色盘（按访客用户名确定性哈希映射，柔和克制无刺眼霓虹）
const STAR_PALETTE_DARK = [
  "#e6a96b",
  "#74b3ff",
  "#c7d4e6",
  "#d9a5b3",
  "#8ec5b9",
  "#f0cb8b",
];
const STAR_PALETTE_LIGHT = [
  "#c27b3c",
  "#2d6bb3",
  "#64748b",
  "#a96075",
  "#3c8578",
  "#b38136",
];

const WEATHER_SHORT_LABELS = {
  clear: "晴",
  cloudy: "阴",
  fog: "雾",
  rain: "雨",
  snow: "雪",
};

const PERIOD_PLATE_GLOW = {
  dawn: { dark: "#272536", light: "#f6ede2" },
  day: { dark: "#162436", light: "#eaf2fb" },
  dusk: { dark: "#2a1f2b", light: "#f7e9de" },
  night: { dark: "#101929", light: "#ebeef5" },
};

export const DEFAULT_GUESTBOOK = {
  lampCount: 0,
  visitors: [],
  notes: [],
};

/**
 * 为指定访客挑选暗/浅双主题对应的确定性星光色。
 */
export function pickVisitorStarColor(author, theme = "dark") {
  const palette = theme === "light" ? STAR_PALETTE_LIGHT : STAR_PALETTE_DARK;
  return palette[hashSeed(author) % palette.length];
}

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
 * 清洗访客 GitHub 用户名。
 */
function sanitizeAuthor(author) {
  return (
    String(author ?? "guest")
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 39) || "guest"
  );
}

/**
 * 解析 Issue 标题指令：
 * - `lamp:` 或 `lamp：` -> 为书桌台灯计数 +1，并在泰安 3D 地形上点亮一座光标
 * - `note: <短句>` -> 计数 +1、记录一条短纸条（同一作者保留最新 1 条），并在风场中点亮暖琥珀灯塔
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
 * 规范化访客簿数据结构，兼容旧版仅含 lampCount / notes 的 guestbook.json。
 */
export function normalizeGuestbookState(raw = DEFAULT_GUESTBOOK) {
  const lampCount = Math.max(0, Number(raw?.lampCount) || 0);
  const notes = Array.isArray(raw?.notes)
    ? raw.notes
        .filter((item) => item?.author && item?.message)
        .map((item) => ({
          author: sanitizeAuthor(item.author),
          message: sanitizeGuestNote(item.message),
          date: String(item.date ?? "").slice(0, 10),
        }))
        .filter((item) => item.message.length > 0)
        .slice(0, MAX_STORED_NOTES)
    : [];

  let visitors = [];
  if (Array.isArray(raw?.visitors)) {
    const seen = new Set();
    for (const item of raw.visitors) {
      if (!item?.author) continue;
      const safe = sanitizeAuthor(item.author);
      const key = safe.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      visitors.push({
        author: safe,
        kind: item.kind === "note" ? "note" : "lamp",
        date: String(item.date ?? "").slice(0, 10),
        visits: Math.max(1, Number(item.visits) || 1),
      });
      if (visitors.length >= MAX_VISITORS) break;
    }
  } else if (notes.length > 0) {
    visitors = notes.map((item) => ({
      author: item.author,
      kind: "note",
      date: item.date,
      visits: 1,
    }));
  }

  return { lampCount, visitors, notes };
}

/**
 * 将一次合法的访客互动应用到 guestbook 状态（纯函数，含同人去重防刷屏）。
 */
export function applyGuestbookEvent(
  state = DEFAULT_GUESTBOOK,
  { title, author, date = new Date().toISOString().slice(0, 10) } = {}
) {
  const parsed = parseGuestbookIssue(title);
  if (parsed.action === "ignore") {
    return { changed: false, action: "ignore", state: normalizeGuestbookState(state) };
  }

  const normalized = normalizeGuestbookState(state);
  const safeAuthor = sanitizeAuthor(author);
  const safeDate = String(date).slice(0, 10);
  const nextLampCount = normalized.lampCount + 1;
  const hasMessage = parsed.action === "note" && parsed.message.length > 0;

  let nextNotes = [...normalized.notes];
  if (hasMessage) {
    nextNotes = nextNotes.filter(
      (item) => item.author.toLowerCase() !== safeAuthor.toLowerCase()
    );
    nextNotes.unshift({
      author: safeAuthor,
      message: parsed.message,
      date: safeDate,
    });
    nextNotes = nextNotes.slice(0, MAX_STORED_NOTES);
  }

  const existingIdx = normalized.visitors.findIndex(
    (item) => item.author.toLowerCase() === safeAuthor.toLowerCase()
  );
  const nextVisitors = [...normalized.visitors];
  if (existingIdx >= 0) {
    const prev = nextVisitors.splice(existingIdx, 1)[0];
    nextVisitors.unshift({
      author: safeAuthor,
      kind: hasMessage || prev.kind === "note" ? "note" : "lamp",
      date: safeDate,
      visits: prev.visits + 1,
    });
  } else {
    nextVisitors.unshift({
      author: safeAuthor,
      kind: hasMessage ? "note" : "lamp",
      date: safeDate,
      visits: 1,
    });
  }

  return {
    changed: true,
    action: parsed.action,
    message: parsed.message,
    state: {
      lampCount: nextLampCount,
      visitors: nextVisitors.slice(0, MAX_VISITORS),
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
    return normalizeGuestbookState(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_GUESTBOOK, visitors: [], notes: [] };
  }
}

async function loadCachedLiveContext(assetsDir) {
  try {
    const raw = await fs.readFile(path.join(assetsDir, "live-state.json"), "utf8");
    const parsed = JSON.parse(raw);
    return {
      weatherKind: parsed?.weatherKind ?? "clear",
      timePeriod: parsed?.timePeriod ?? "night",
      solarTerm: parsed?.solarTerm ?? "",
      windSpeed: typeof parsed?.windSpeed === "number" ? parsed.windSpeed : null,
      windDirection:
        typeof parsed?.windDirection === "number" ? parsed.windDirection : null,
      activityState: parsed?.activityState ?? "steady",
    };
  } catch {
    return {
      weatherKind: "clear",
      timePeriod: "night",
      solarTerm: "",
      windSpeed: null,
      windDirection: null,
      activityState: "steady",
    };
  }
}

/**
 * 渲染「泰安 3D 地形风场与访客印迹」双主题 SVG：
 * - 上半段（804×288px 展陈画框）：真实 3D 泰山与泰安 DEM 高程地形（约 25×21km）
 *   + 贴地真实 OSM 泰安路网（东岳大街/环山路/京台高速/天平湖）
 *   + 微软天气风格实时风场流线、方向罗盘与风速色阶
 *   + 访客 3D 地形灯塔标；
 * - 下半段：最近 6 条访客纸条档案与最近路过者名单。
 */
export function renderGuestConstellationSvg(
  state = DEFAULT_GUESTBOOK,
  { theme = "dark", liveContext = {} } = {}
) {
  const isDark = theme !== "light";
  const palette = isDark ? THEME_TOKENS.dark : THEME_TOKENS.light;
  const normalized = normalizeGuestbookState(state);
  const visitors = normalized.visitors;
  const notes = normalized.notes.slice(0, MAX_VISIBLE_NOTES);

  const weatherKind = WEATHER_SHORT_LABELS[liveContext?.weatherKind]
    ? liveContext.weatherKind
    : "clear";
  const timePeriod = PERIOD_PLATE_GLOW[liveContext?.timePeriod]
    ? liveContext.timePeriod
    : "night";

  const width = 840;
  const plate = { x: 18, y: 38, w: 804, h: 288 };

  const hasNotes = notes.length > 0;
  const hasVisitors = visitors.length > 0;
  let height = plate.y + plate.h + 16; // 342px
  if (hasNotes) {
    height = plate.y + plate.h + 34 + notes.length * 26 + (hasVisitors ? 24 : 8);
  } else if (hasVisitors) {
    height = plate.y + plate.h + 40;
  }

  const plate3d = buildTaian3dWindPlate({
    plate,
    theme,
    visitors,
    notes: normalized.notes,
    liveContext: {
      ...liveContext,
      weatherKind,
      timePeriod,
    },
  });

  const plateClipId = `gb-plate-clip-${theme}`;
  const plateBgId = `gb-plate-bg-${theme}`;
  const glowTint = isDark
    ? PERIOD_PLATE_GLOW[timePeriod].dark
    : PERIOD_PLATE_GLOW[timePeriod].light;

  const headerRight =
    normalized.lampCount > 0
      ? `共 ${normalized.lampCount} 次点灯 · ${visitors.length} 处路过坐标`
      : `实况 ${plate3d.windSummary} · 等待第一盏灯`;

  const emptyOverlay = !hasVisitors
    ? `<g class="gb-empty-overlay">
      <rect x="${plate.x + 12}" y="${plate.y + plate.h - 26}" width="268" height="19" rx="9.5" fill="${palette.cardBg}" fill-opacity="${isDark ? "0.78" : "0.86"}" stroke="${palette.border}" stroke-width="0.75" />
      <text class="empty-hint" x="${plate.x + 146}" y="${plate.y + plate.h - 13.5}" text-anchor="middle">泰安实时风场流动中 · 点灯即可在山城留下一束光</text>
    </g>`
    : "";

  // 下半段：纸条档案与最近路过者名单
  let lowerContent = "";
  const archiveTop = plate.y + plate.h + 14;
  if (hasNotes) {
    const noteRows = notes
      .map((item, idx) => {
        const y = archiveTop + 20 + idx * 26;
        const dotColor = pickVisitorStarColor(item.author, theme);
        return `<circle cx="28" cy="${y - 4}" r="2.2" fill="${dotColor}" />
    <text class="author" x="39" y="${y}">@${escapeXml(item.author)}</text>
    <text class="body" x="166" y="${y}">${escapeXml(item.message)}</text>
    <text class="meta" x="816" y="${y}" text-anchor="end">${escapeXml(item.date)}</text>`;
      })
      .join("\n    ");

    const rosterY = archiveTop + 20 + notes.length * 26 + 6;
    const recentHandles = visitors
      .slice(0, 8)
      .map((v) => `@${v.author}`)
      .join(" · ");
    const rosterSuffix = visitors.length > 8 ? ` 等 ${visitors.length} 位` : "";
    const rosterLine = hasVisitors
      ? `<text class="roster" x="24" y="${rosterY}">最近路过：${escapeXml(recentHandles + rosterSuffix)}</text>`
      : "";

    lowerContent = `${noteRows}
    ${rosterLine}`;
  } else if (hasVisitors) {
    const recentHandles = visitors
      .slice(0, 8)
      .map((v) => `@${v.author}`)
      .join(" · ");
    const rosterSuffix = visitors.length > 8 ? ` 等 ${visitors.length} 位` : "";
    lowerContent = `<text class="roster" x="24" y="${archiveTop + 14}">最近点亮台灯：${escapeXml(recentHandles + rosterSuffix)}</text>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title description">
  <title id="title">泰安 3D 实景风场与路过纸条</title>
  <desc id="description">${escapeXml(`泰安 3D 真实高程与路网风场：${headerRight} · ${plate3d.plateCaption}`)}</desc>
  <defs>
    <clipPath id="${plateClipId}">
      <rect x="${plate.x}" y="${plate.y}" width="${plate.w}" height="${plate.h}" rx="6" />
    </clipPath>
    <radialGradient id="${plateBgId}" cx="50%" cy="28%" r="76%">
      <stop offset="0%" stop-color="${glowTint}" stop-opacity="${isDark ? "0.95" : "0.90"}" />
      <stop offset="100%" stop-color="${palette.cardBg}" stop-opacity="1" />
    </radialGradient>
    ${plate3d.defs}
  </defs>
  <style>
    .card { fill: ${palette.cardBg}; stroke: ${palette.border}; }
    .plate-border { fill: none; stroke: ${palette.divider}; stroke-width: 0.9; }
    .heading { fill: ${palette.title}; font: 600 13px ${FONT_SANS}; }
    .subtitle { fill: ${palette.muted}; font: 400 10.5px ${FONT_SANS}; }
    .author { fill: ${palette.warm}; font: 600 11px ${FONT_MONO}; }
    .body { fill: ${palette.body}; font: 400 12px ${FONT_SANS}; }
    .empty-hint { fill: ${palette.muted}; font: 400 9.5px ${FONT_SANS}; }
    .plate-meta { fill: ${palette.muted}; font: 400 8.5px ${FONT_MONO}; letter-spacing: 0.3px; opacity: 0.7; }
    .roster { fill: ${palette.muted}; font: 400 10.5px ${FONT_MONO}; }
    .meta { fill: ${palette.muted}; font: 400 10.5px ${FONT_MONO}; font-variant-numeric: tabular-nums; }
    .gb-twinkle { animation: gb-star-pulse 4.5s ease-in-out infinite; }
    @keyframes gb-star-pulse {
      0%, 100% { opacity: 0.55; }
      50% { opacity: 1; }
    }
    @media (prefers-reduced-motion: reduce) {
      .gb-twinkle { animation: none; opacity: 0.92; }
    }
    ${plate3d.css}
  </style>

  <rect class="card" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="${CARD_RADIUS}" />

  <!-- 顶部标题与实时风场/访客统计 -->
  <text class="heading" x="24" y="25">泰安实景风场</text>
  <text class="subtitle" x="114" y="24.6">泰山 3D 真实高程 · OSM 泰安路网 · 实时地形绕流</text>
  <text class="meta" x="816" y="25" text-anchor="end">${escapeXml(headerRight)}</text>

  <!-- 804x288 3D 泰山与泰安实景风场画框 -->
  <g clip-path="url(#${plateClipId})">
    <rect x="${plate.x}" y="${plate.y}" width="${plate.w}" height="${plate.h}" fill="url(#${plateBgId})" />
    ${plate3d.markup}
    ${emptyOverlay}
  </g>
  <rect class="plate-border" x="${plate.x}" y="${plate.y}" width="${plate.w}" height="${plate.h}" rx="6" />

  ${lowerContent}
</svg>
`;
}

/**
 * 兼容旧导出名：直接委托给升级后的泰安 3D 实景风场卡片渲染器。
 */
export function renderGuestNotesSvg(state = DEFAULT_GUESTBOOK, options = {}) {
  return renderGuestConstellationSvg(state, options);
}

/**
 * 写入明暗双版泰安 3D 实景风场 SVG（未显式传入 liveContext 时自动读取 assets/live-state.json）。
 */
export async function writeGuestConstellationSvgs(
  state = DEFAULT_GUESTBOOK,
  outputDirectory,
  liveContext
) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const output = outputDirectory
    ? path.resolve(outputDirectory)
    : path.resolve(scriptDir, "../assets/generated");
  const assetsDir = path.resolve(scriptDir, "../assets");
  await fs.mkdir(output, { recursive: true });

  const resolvedContext = liveContext ?? (await loadCachedLiveContext(assetsDir));
  const darkPath = path.join(output, "guestbook-constellation-dark.svg");
  const lightPath = path.join(output, "guestbook-constellation-light.svg");
  await Promise.all([
    fs.writeFile(
      darkPath,
      renderGuestConstellationSvg(state, { theme: "dark", liveContext: resolvedContext }),
      "utf8"
    ),
    fs.writeFile(
      lightPath,
      renderGuestConstellationSvg(state, { theme: "light", liveContext: resolvedContext }),
      "utf8"
    ),
  ]);
  return [darkPath, lightPath];
}

/**
 * 生成 README 折叠抽屉的 Markdown 片段（默认收起，保持主页版面克制）。
 */
export function renderGuestbookDrawerMarkdown(state = DEFAULT_GUESTBOOK) {
  const normalized = normalizeGuestbookState(state);
  const summary =
    normalized.lampCount > 0
      ? `泰安 3D 实景风场与纸条（已点亮 ${normalized.lampCount} 盏灯 · ${normalized.visitors.length} 处路过）`
      : "泰安 3D 实景风场与纸条（泰山高程 · 真实路网 · 实时风场）";

  return `<details>
<summary>${summary}</summary>
<br>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/generated/guestbook-constellation-dark.svg" />
  <source media="(prefers-color-scheme: light), (prefers-color-scheme: no-preference)" srcset="./assets/generated/guestbook-constellation-light.svg" />
  <img width="100%" src="./assets/generated/guestbook-constellation-light.svg" alt="泰安 3D 实景风场与访客纸条" />
</picture>
</details>`;
}

/**
 * 同步更新 README.md 中 GUESTBOOK_DRAWER 标记内的折叠抽屉摘要（若无标记则静默跳过）。
 */
export async function syncGuestbookDrawerInReadme(state, readmePath) {
  const target =
    readmePath ??
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../README.md");

  try {
    const readme = await fs.readFile(target, "utf8");
    const markerPattern =
      /<!-- GUESTBOOK_DRAWER:START -->[\s\S]*?<!-- GUESTBOOK_DRAWER:END -->/;
    if (!markerPattern.test(readme)) {
      return false;
    }
    const nextBlock = `<!-- GUESTBOOK_DRAWER:START -->\n${renderGuestbookDrawerMarkdown(
      state
    )}\n<!-- GUESTBOOK_DRAWER:END -->`;
    const nextReadme = readme.replace(markerPattern, nextBlock);
    if (nextReadme !== readme) {
      await fs.writeFile(target, nextReadme, "utf8");
      return true;
    }
    return false;
  } catch {
    return false;
  }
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
  await Promise.all([
    writeHeroBanners({
      lampCount: result.state.lampCount,
      latestNote: result.state.notes[0] ?? null,
    }),
    writeGuestConstellationSvgs(result.state),
    syncGuestbookDrawerInReadme(result.state),
  ]);

  console.log(
    `Updated guestbook: action=${result.action}, lampCount=${result.state.lampCount}, visitors=${result.state.visitors.length}`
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
