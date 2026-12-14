import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CARD_RADIUS,
  FONT_MONO,
  FONT_SANS,
  THEME_TOKENS,
  escapeXml,
} from "./theme-tokens.mjs";

const DIAGRAM_WIDTH = 840;
const DIAGRAM_HEIGHT = 270;

export const CRAFT_MAP = {
  title: "技术栈与工作台",
  subtitle: "日常开发主力工具与近期探索",
  groups: [
    {
      id: "mobile",
      title: "移动端与端侧",
      tag: "ANDROID · NATIVE",
      tone: "accent",
      items: [
        { name: "Kotlin", role: "主力语言 · Flow", icon: "kotlin", color: "#9b7bff" },
        { name: "Jetpack Compose", role: "声明式 UI 架构", icon: "compose", color: "#58a6ff" },
        { name: "Android NDK", role: "C++ · JNI 桥接", icon: "ndk", color: "#4ec994" },
        { name: "ncnn / Vulkan", role: "端侧离线推理", icon: "vulkan", color: "#e6a96b" },
        { name: "Room", role: "本地离线存储", icon: "room", color: "#68b5ff" },
        { name: "Hilt / Gradle", role: "依赖注入与构建", icon: "hilt", color: "#9aa8ba" },
      ],
    },
    {
      id: "web",
      title: "Web 与后端服务",
      tag: "FULL-STACK",
      tone: "accent",
      items: [
        { name: "TypeScript", role: "前后端类型系统", icon: "typescript", color: "#4d9cf5" },
        { name: "Vue 3", role: "响应式前端组件", icon: "vue", color: "#4ec994" },
        { name: "Node.js", role: "运行时与自动化", icon: "node", color: "#68b86b" },
        { name: "Express", role: "轻量接口服务", icon: "express", color: "#9aa8ba" },
        { name: "TypeORM", role: "实体与数据迁移", icon: "typeorm", color: "#e0876a" },
        { name: "MySQL", role: "关系型数据持久化", icon: "mysql", color: "#5ca0d3" },
      ],
    },
  ],
  tooling: {
    title: "工程与交付",
    tag: "TOOLING & CI",
    items: [
      { name: "Docker", icon: "docker", color: "#4ea8e8", width: 102 },
      { name: "GitHub Actions", icon: "actions", color: "#74b3ff", width: 152 },
      { name: "Vite", icon: "vite", color: "#e6b85c", width: 96 },
      { name: "Git", icon: "git", color: "#e07a5f", width: 96 },
    ],
  },
  exploring: {
    title: "近期在看",
    tag: "EXPLORING",
    items: [
      { name: "SwiftUI", icon: "swift", color: "#f08257", width: 102 },
      { name: "iOS", icon: "ios", color: "#e6a96b", width: 68 },
      { name: "KMP", icon: "kmp", color: "#9b7bff", width: 92 },
    ],
  },
};

/**
 * 渲染统一细线/极简几何风格的 14x14 品牌微图标（在 16x16 局部坐标系内居中绘制）。
 */
function renderBrandGlyph(icon, color) {
  switch (icon) {
    case "kotlin":
      return `<path d="M2.5,2.5 H13.5 L8,8 L13.5,13.5 H2.5 Z" fill="none" stroke="${color}" stroke-width="1.35" stroke-linejoin="round" />
      <path d="M2.5,13.5 L8,8" stroke="${color}" stroke-width="1.2" opacity="0.6" />`;
    case "compose":
      return `<polygon points="8,1.8 13.4,4.9 13.4,11.1 8,14.2 2.6,11.1 2.6,4.9" fill="none" stroke="${color}" stroke-width="1.3" stroke-linejoin="round" />
      <rect x="5.6" y="5.6" width="4.8" height="4.8" rx="1" fill="${color}" opacity="0.85" />`;
    case "ndk":
      return `<rect x="4" y="4" width="8" height="8" rx="1.4" fill="none" stroke="${color}" stroke-width="1.3" />
      <path d="M6.2,1.8 V4 M9.8,1.8 V4 M6.2,12 V14.2 M9.8,12 V14.2 M1.8,6.2 H4 M1.8,9.8 H4 M12,6.2 H14.2 M12,9.8 H14.2" stroke="${color}" stroke-width="1.2" stroke-linecap="round" />
      <circle cx="8" cy="8" r="1.3" fill="${color}" />`;
    case "vulkan":
      return `<path d="M2.2,3.4 L8,13.2 L13.8,3.4" fill="none" stroke="${color}" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M5.2,3.4 L8,8.4 L10.8,3.4" fill="none" stroke="${color}" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" opacity="0.65" />`;
    case "room":
      return `<ellipse cx="8" cy="4.2" rx="4.8" ry="1.8" fill="none" stroke="${color}" stroke-width="1.25" />
      <path d="M3.2,4.2 V11.8 C3.2,12.8 5.3,13.6 8,13.6 C10.7,13.6 12.8,12.8 12.8,11.8 V4.2" fill="none" stroke="${color}" stroke-width="1.25" />
      <path d="M3.2,8 C3.2,9 5.3,9.8 8,9.8 C10.7,9.8 12.8,9 12.8,8" fill="none" stroke="${color}" stroke-width="1.15" opacity="0.65" />`;
    case "hilt":
      return `<path d="M8,2 L13.2,5 V11 L8,14 L2.8,11 V5 Z" fill="none" stroke="${color}" stroke-width="1.25" stroke-linejoin="round" />
      <path d="M2.8,5 L8,8 L13.2,5 M8,8 V14" fill="none" stroke="${color}" stroke-width="1.15" opacity="0.7" />`;
    case "typescript":
      return `<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2" fill="none" stroke="${color}" stroke-width="1.25" />
      <path d="M4.6,6.3 H8.6 M6.6,6.3 V11.5 M11.6,7.2 C11.1,6.5 9.8,6.5 9.8,7.6 C9.8,8.6 11.7,8.7 11.7,10.1 C11.7,11.3 10.3,11.6 9.5,10.9" fill="none" stroke="${color}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" />`;
    case "vue":
      return `<path d="M2,3 L8,13.2 L14,3" fill="none" stroke="${color}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M4.8,3 L8,8.5 L11.2,3" fill="none" stroke="${color}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" opacity="0.72" />`;
    case "node":
      return `<polygon points="8,1.8 13.4,4.9 13.4,11.1 8,14.2 2.6,11.1 2.6,4.9" fill="none" stroke="${color}" stroke-width="1.3" stroke-linejoin="round" />
      <path d="M6,9.6 V6.4 L10,9.6 V6.4" fill="none" stroke="${color}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" />`;
    case "express":
      return `<path d="M2.6,5.5 H13.4 M2.6,10.5 H13.4" stroke="${color}" stroke-width="1.25" stroke-linecap="round" opacity="0.55" />
      <path d="M4.2,3.5 L8,8 L4.2,12.5 M11.8,3.5 L8,8 L11.8,12.5" fill="none" stroke="${color}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />`;
    case "typeorm":
      return `<rect x="2.2" y="2.8" width="4.4" height="4.4" rx="1" fill="none" stroke="${color}" stroke-width="1.25" />
      <rect x="9.4" y="8.8" width="4.4" height="4.4" rx="1" fill="none" stroke="${color}" stroke-width="1.25" />
      <path d="M6.6,5 H11.6 V8.8" fill="none" stroke="${color}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />`;
    case "mysql":
      return `<ellipse cx="8" cy="4.4" rx="4.6" ry="1.7" fill="none" stroke="${color}" stroke-width="1.25" />
      <path d="M3.4,4.4 V11.4 C3.4,12.4 5.5,13.2 8,13.2 C10.5,13.2 12.6,12.4 12.6,11.4 V4.4" fill="none" stroke="${color}" stroke-width="1.25" />
      <path d="M5.6,8.4 L7.2,10 L10.6,7" fill="none" stroke="${color}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />`;
    case "docker":
      return `<rect x="3" y="6.2" width="2.5" height="2.2" rx="0.4" fill="${color}" opacity="0.85" />
      <rect x="6.2" y="6.2" width="2.5" height="2.2" rx="0.4" fill="${color}" opacity="0.85" />
      <rect x="6.2" y="3.4" width="2.5" height="2.2" rx="0.4" fill="${color}" opacity="0.6" />
      <rect x="9.4" y="6.2" width="2.5" height="2.2" rx="0.4" fill="${color}" opacity="0.85" />
      <path d="M2,9.8 H13.8 C13.2,12.4 10.6,13.6 7.4,13.6 C4.4,13.6 2.4,12.1 2,9.8 Z" fill="none" stroke="${color}" stroke-width="1.25" stroke-linejoin="round" />`;
    case "actions":
      return `<circle cx="8" cy="8" r="5.6" fill="none" stroke="${color}" stroke-width="1.25" />
      <polygon points="6.6,5.4 11,8 6.6,10.6" fill="${color}" />`;
    case "vite":
      return `<path d="M9.6,1.8 L3.8,8.6 H8 L6.4,14.2 L12.2,7.4 H8 Z" fill="none" stroke="${color}" stroke-width="1.3" stroke-linejoin="round" />`;
    case "git":
      return `<circle cx="5" cy="4.2" r="1.5" fill="none" stroke="${color}" stroke-width="1.25" />
      <circle cx="5" cy="11.8" r="1.5" fill="none" stroke="${color}" stroke-width="1.25" />
      <circle cx="11.2" cy="7.2" r="1.5" fill="none" stroke="${color}" stroke-width="1.25" />
      <path d="M5,5.7 V10.3 M5,5.7 C5,7.4 7.5,7.2 9.7,7.2" fill="none" stroke="${color}" stroke-width="1.25" stroke-linecap="round" />`;
    case "swift":
      return `<path d="M3,11.6 C6.2,13.6 10.4,12.6 12.6,9.4 C11.4,9.8 9.8,9.2 8.2,7.8 C10,8.2 11.4,7.4 12.4,5.4 C10.4,6.4 8.2,5.6 5.6,3.2 C6.6,5.4 7.6,7.2 8.6,8.2 C6.6,7.6 4.8,6.2 3.4,4.8 C4.6,7.6 6.8,9.8 8.4,10.6 C6.4,11.2 4.6,11.2 3,11.6 Z" fill="${color}" opacity="0.9" />`;
    case "ios":
      return `<rect x="4.4" y="2" width="7.2" height="12" rx="1.6" fill="none" stroke="${color}" stroke-width="1.25" />
      <line x1="6.8" y1="11.8" x2="9.2" y2="11.8" stroke="${color}" stroke-width="1.25" stroke-linecap="round" />`;
    case "kmp":
      return `<polygon points="8,2 13.6,8 8,14 2.4,8" fill="none" stroke="${color}" stroke-width="1.25" stroke-linejoin="round" />
      <polygon points="8,5.2 10.8,8 8,10.8 5.2,8" fill="${color}" opacity="0.82" />`;
    default:
      return `<circle cx="8" cy="8" r="3.5" fill="${color}" />`;
  }
}

const LIGHT_ICON_COLORS = {
  kotlin: "#7c52f2",
  compose: "#2b73d6",
  ndk: "#239b6a",
  vulkan: "#c27b3c",
  room: "#2f78cf",
  hilt: "#64748b",
  typescript: "#2b6fc2",
  vue: "#2f9e6b",
  node: "#458f48",
  express: "#64748b",
  typeorm: "#c76448",
  mysql: "#3574a6",
  docker: "#2980c4",
  actions: "#2d6bb3",
  vite: "#c48b22",
  git: "#c75d42",
  swift: "#d96438",
  ios: "#c27b3c",
  kmp: "#7c52f2",
};

/**
 * 渲染 Bento 工具架微图标 SVG（方案 A + 交错编排出场动效 + 顶部微光扫过）。
 */
export function renderCraftDiagram({ theme = "dark", data = CRAFT_MAP } = {}) {
  const isDark = theme !== "light";
  const palette = isDark ? THEME_TOKENS.dark : THEME_TOKENS.light;
  const tileBg = isDark ? "#131922" : "#f4f2eb";
  const tileBorder = isDark ? "#232d3b" : "#e5e0d4";
  const iconBoxBg = isDark ? "#0d1117" : "#ffffff";
  const sheenId = `bento-sheen-${theme}`;
  const warmSheenId = `bento-warm-sheen-${theme}`;
  const pickColor = (item) => (isDark ? item.color : LIGHT_ICON_COLORS[item.icon] ?? item.color);

  // 渲染顶部两张主力 Bento 卡（各 413x192，中间留 12px 呼吸槽）
  let tileCounter = 0;
  const topCards = data.groups
    .slice(0, 2)
    .map((group, groupIdx) => {
      const cardX = groupIdx === 0 ? 0.5 : 426.5;
      const cardDelay = (0.04 + groupIdx * 0.11).toFixed(2);
      const headerDot = group.tone === "warm" ? palette.warm : palette.accent;

      const tiles = group.items
        .map((item, idx) => {
          const col = idx % 2;
          const row = Math.floor(idx / 2);
          const tx = cardX + 15.5 + col * 196;
          const ty = 44 + row * 47;
          const tileDelay = (0.14 + tileCounter * 0.045).toFixed(3);
          tileCounter += 1;
          const iconTint = pickColor(item);

          return `<g class="bento-tile" style="animation-delay:${tileDelay}s">
      <rect x="${tx}" y="${ty}" width="185" height="38" rx="7" fill="${tileBg}" stroke="${tileBorder}" />
      <rect x="${tx + 8}" y="${ty + 7}" width="24" height="24" rx="5.5" fill="${iconBoxBg}" stroke="${tileBorder}" />
      <g transform="translate(${tx + 12}, ${ty + 11})">
        ${renderBrandGlyph(item.icon, iconTint)}
      </g>
      <text class="tile-name" x="${tx + 40}" y="${ty + 17}">${escapeXml(item.name)}</text>
      <text class="tile-role" x="${tx + 40}" y="${ty + 30}">${escapeXml(item.role)}</text>
    </g>`;
        })
        .join("\n    ");

      return `<g class="bento-card" style="animation-delay:${cardDelay}s">
    <rect class="card" x="${cardX}" y="0.5" width="413" height="192" rx="${CARD_RADIUS}" />
    <line class="top-sheen" x1="${cardX + 18}" y1="1.2" x2="${cardX + 395}" y2="1.2" stroke="url(#${sheenId})" stroke-width="1.2" style="animation-delay:${(0.55 + groupIdx * 0.15).toFixed(2)}s" />
    <circle cx="${cardX + 20}" cy="24" r="3" fill="${headerDot}" />
    <text class="card-title" x="${cardX + 31}" y="28">${escapeXml(group.title)}</text>
    <text class="card-tag" x="${cardX + 397}" y="27.5" text-anchor="end">${escapeXml(group.tag)}</text>
    ${tiles}
  </g>`;
    })
    .join("\n\n  ");

  // 渲染左下「工程与交付」窄通栏 Bento 卡（x: 0.5, width: 510, y: 204.5, height: 65）
  let toolCursorX = 16;
  const toolingChips = data.tooling.items
    .map((item, idx) => {
      const cx = toolCursorX;
      toolCursorX += item.width + 10;
      const delay = (0.48 + idx * 0.05).toFixed(2);
      return `<g class="bento-tile" style="animation-delay:${delay}s">
      <rect x="${cx}" y="233" width="${item.width}" height="25" rx="6" fill="${tileBg}" stroke="${tileBorder}" />
      <g transform="translate(${cx + 7}, 237.5) scale(0.95)">
        ${renderBrandGlyph(item.icon, pickColor(item))}
      </g>
      <text class="chip-name" x="${cx + 28}" y="249.5">${escapeXml(item.name)}</text>
    </g>`;
    })
    .join("\n    ");

  // 渲染右下「近期在看」暖琥珀强调卡（x: 522.5, width: 317, y: 204.5, height: 65）
  let exploreCursorX = 538;
  const exploringChips = data.exploring.items
    .map((item, idx) => {
      const cx = exploreCursorX;
      exploreCursorX += item.width + 10;
      const delay = (0.58 + idx * 0.05).toFixed(2);
      return `<g class="bento-tile" style="animation-delay:${delay}s">
      <rect x="${cx}" y="233" width="${item.width}" height="25" rx="6" fill="${tileBg}" stroke="${tileBorder}" />
      <g transform="translate(${cx + 7}, 237.5) scale(0.95)">
        ${renderBrandGlyph(item.icon, pickColor(item))}
      </g>
      <text class="chip-name" x="${cx + 28}" y="249.5">${escapeXml(item.name)}</text>
    </g>`;
    })
    .join("\n    ");

  const warmCardBorder = isDark ? "rgba(230,169,107,0.34)" : "rgba(194,123,60,0.30)";
  const descItems = [
    ...data.groups.flatMap((g) => g.items.map((i) => i.name)),
    ...data.tooling.items.map((i) => i.name),
    ...data.exploring.items.map((i) => i.name),
  ].join("、");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${DIAGRAM_WIDTH}" height="${DIAGRAM_HEIGHT}" viewBox="0 0 ${DIAGRAM_WIDTH} ${DIAGRAM_HEIGHT}" role="img" aria-labelledby="title description">
  <title id="title">${escapeXml(data.title)}</title>
  <desc id="description">${escapeXml(`${data.subtitle}：${descItems}`)}</desc>
  <defs>
    <linearGradient id="${sheenId}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${palette.accent}" stop-opacity="0" />
      <stop offset="50%" stop-color="${palette.accent}" stop-opacity="${isDark ? "0.7" : "0.55"}" />
      <stop offset="100%" stop-color="${palette.accent}" stop-opacity="0" />
    </linearGradient>
    <linearGradient id="${warmSheenId}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${palette.warm}" stop-opacity="0" />
      <stop offset="50%" stop-color="${palette.warm}" stop-opacity="${isDark ? "0.75" : "0.6"}" />
      <stop offset="100%" stop-color="${palette.warm}" stop-opacity="0" />
    </linearGradient>
  </defs>
  <style>
    .card { fill: ${palette.cardBg}; stroke: ${palette.border}; }
    .card-warm { fill: ${palette.cardBg}; stroke: ${warmCardBorder}; }
    .card-title { fill: ${palette.title}; font: 600 13px ${FONT_SANS}; }
    .card-tag { fill: ${palette.muted}; font: 500 9.5px ${FONT_MONO}; letter-spacing: 0.7px; }
    .tile-name { fill: ${palette.title}; font: 600 11.5px ${FONT_SANS}; }
    .tile-role { fill: ${palette.muted}; font: 400 9.5px ${FONT_SANS}; }
    .chip-name { fill: ${palette.title}; font: 500 11px ${FONT_MONO}; }

    @keyframes bento-card-in {
      0% { opacity: 0; transform: translateY(10px); }
      100% { opacity: 1; transform: translateY(0); }
    }
    @keyframes bento-tile-in {
      0% { opacity: 0; transform: translateY(6px); }
      100% { opacity: 1; transform: translateY(0); }
    }
    @keyframes top-sheen-pass {
      0% { opacity: 0; }
      40% { opacity: 0.9; }
      100% { opacity: 0.18; }
    }
    @keyframes warm-pulse {
      0%, 100% { opacity: 0.48; }
      50% { opacity: 1; }
    }

    .bento-card {
      animation: bento-card-in 0.56s cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    .bento-tile {
      animation: bento-tile-in 0.44s cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    .top-sheen {
      animation: top-sheen-pass 1.3s ease-out both;
    }
    .warm-dot {
      animation: warm-pulse 3.6s ease-in-out infinite;
    }

    @media (prefers-reduced-motion: reduce) {
      .bento-card, .bento-tile, .top-sheen, .warm-dot {
        animation: none !important;
        opacity: 1 !important;
        transform: none !important;
      }
    }
  </style>

  ${topCards}

  <g class="bento-card" style="animation-delay:0.26s">
    <rect class="card" x="0.5" y="204.5" width="510" height="65" rx="${CARD_RADIUS}" />
    <circle cx="20.5" cy="220" r="2.8" fill="${palette.accent}" />
    <text class="card-title" x="31" y="224">${escapeXml(data.tooling.title)}</text>
    <text class="card-tag" x="494" y="223.5" text-anchor="end">${escapeXml(data.tooling.tag)}</text>
    ${toolingChips}
  </g>

  <g class="bento-card" style="animation-delay:0.36s">
    <rect class="card-warm" x="522.5" y="204.5" width="317" height="65" rx="${CARD_RADIUS}" />
    <line class="top-sheen" x1="540" y1="205.2" x2="822" y2="205.2" stroke="url(#${warmSheenId})" stroke-width="1.2" style="animation-delay:0.85s" />
    <circle class="warm-dot" cx="542.5" cy="220" r="3" fill="${palette.warm}" />
    <text class="card-title" x="553" y="224">${escapeXml(data.exploring.title)}</text>
    <text class="card-tag" x="823" y="223.5" text-anchor="end">${escapeXml(data.exploring.tag)}</text>
    ${exploringChips}
  </g>
</svg>
`;
}

/**
 * 写入明暗双版 Bento 技术栈工作台 SVG。
 */
export async function writeCraftDiagrams(outputDirectory) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const output = outputDirectory
    ? path.resolve(outputDirectory)
    : path.resolve(scriptDir, "../assets/generated");
  await fs.mkdir(output, { recursive: true });

  const darkPath = path.join(output, "craft-diagram-dark.svg");
  const lightPath = path.join(output, "craft-diagram-light.svg");

  await Promise.all([
    fs.writeFile(darkPath, renderCraftDiagram({ theme: "dark" }), "utf8"),
    fs.writeFile(lightPath, renderCraftDiagram({ theme: "light" }), "utf8"),
  ]);

  return [darkPath, lightPath];
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
const modulePath = fileURLToPath(import.meta.url);
if (invokedPath && invokedPath.toLowerCase() === modulePath.toLowerCase()) {
  await writeCraftDiagrams();
}
