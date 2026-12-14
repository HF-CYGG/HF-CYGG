import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CARD_RADIUS,
  FONT_MONO,
  FONT_SANS,
  THEME_TOKENS,
  escapeXml,
  loadImageDataUri,
} from "./theme-tokens.mjs";

const CARD_WIDTH = 414;
const CARD_HEIGHT = 176;

export const FEATURED_PROJECTS = [
  {
    slug: "dawn-course",
    repo: "HF-CYGG/Dawn-Course",
    title: "Dawn Course",
    subtitle: "开源 Android 课程表",
    description: ["适配新旧正方、强智与青果教务", "本地优先，支持桌面组件与备份同步"],
    techs: ["Kotlin", "Compose", "Room"],
    note: "GPL-3.0 开源，免费无广告",
    previews: {
      dark: "dawn-course-dark.jpg",
      light: "dawn-course-light.jpg",
    },
  },
  {
    slug: "lumasr",
    repo: "HF-CYGG/LumaSR",
    title: "LumaSR",
    subtitle: "离线 AI 图像超分",
    description: ["基于 ncnn 与 Vulkan 在手机本地推理", "支持分块处理、实时预览与大图导出"],
    techs: ["Kotlin", "NDK", "Vulkan"],
    note: "内置 Waifu2x / RealCUGAN / ESRGAN",
    previews: {
      dark: "lumasr-preview.jpg",
      light: "lumasr-preview.jpg",
    },
  },
  {
    slug: "y-link",
    repo: "HF-CYGG/Y-Link",
    title: "Y-Link",
    subtitle: "文创出入库与 O2O 系统",
    description: ["覆盖线上预订、线下核销与库存流转", "前后端分离，包含供货与权限管理"],
    techs: ["Vue 3", "TypeScript", "Express"],
    note: "Vue 3 + Express，支持 Docker 部署",
    previews: {
      dark: "y-link-preview.jpg",
      light: "y-link-preview.jpg",
    },
  },
  {
    slug: "equiptrack",
    repo: "HF-CYGG/EquipTrack",
    title: "EquipTrack",
    subtitle: "高校组织物资追踪",
    description: ["面向社团与实验室的器材管理", "覆盖登记、借用、审批与归还"],
    techs: ["Kotlin", "Node.js", "MySQL"],
    note: "Android 客户端 + Node.js 服务端",
    previews: null,
  },
];

function estimatePillWidth(label) {
  return Math.max(40, Math.round(Array.from(label).length * 6.0 + 16));
}

function renderPills(techs) {
  let x = 20;
  const y = 114;
  const gap = 6;

  return techs
    .slice(0, 3)
    .map((tech) => {
      const width = estimatePillWidth(tech);
      const markup = `<rect class="pill" x="${x}" y="${y}" width="${width}" height="20" rx="5" />
  <text class="pill-text" x="${x + width / 2}" y="${y + 13.5}" text-anchor="middle">${escapeXml(tech)}</text>`;
      x += width + gap;
      return markup;
    })
    .join("\n  ");
}

/**
 * EquipTrack 无现成 UI 截图，右侧渲染杂志编辑风（无阴影）业务流转微图。
 */
function renderEquipTrackFlowDiagram(palette) {
  return `<g transform="translate(248, 14)" aria-hidden="true">
    <rect x="0.5" y="0.5" width="151" height="147" rx="8" fill="${palette.cardSubtleBg}" stroke="${palette.border}" />
    <text x="14" y="24" fill="${palette.muted}" font-family='${FONT_MONO}' font-size="9.5">workflow / state</text>
    <line x1="14" y1="32" x2="138" y2="32" stroke="${palette.divider}" stroke-width="1" />

    <rect x="14" y="42" width="54" height="24" rx="5" fill="${palette.pillBg}" stroke="${palette.border}" />
    <text x="41" y="57.5" text-anchor="middle" fill="${palette.body}" font-family='${FONT_SANS}' font-size="10.5" font-weight="500">登记入库</text>

    <line x1="68" y1="54" x2="84" y2="54" stroke="${palette.accent}" stroke-width="1.2" />
    <polygon points="84,54 79,51 79,57" fill="${palette.accent}" />

    <rect x="84" y="42" width="54" height="24" rx="5" fill="${palette.accentSoft}" stroke="${palette.accent}" />
    <text x="111" y="57.5" text-anchor="middle" fill="${palette.accent}" font-family='${FONT_SANS}' font-size="10.5" font-weight="600">借用申请</text>

    <line x1="111" y1="66" x2="111" y2="84" stroke="${palette.warm}" stroke-width="1.2" />
    <polygon points="111,84 108,79 114,79" fill="${palette.warm}" />

    <rect x="84" y="84" width="54" height="24" rx="5" fill="${palette.warmSoft}" stroke="${palette.warm}" />
    <text x="111" y="99.5" text-anchor="middle" fill="${palette.warm}" font-family='${FONT_SANS}' font-size="10.5" font-weight="600">权限审批</text>

    <line x1="84" y1="96" x2="68" y2="96" stroke="${palette.muted}" stroke-width="1.2" />
    <polygon points="68,96 73,93 73,99" fill="${palette.muted}" />

    <rect x="14" y="84" width="54" height="24" rx="5" fill="${palette.pillBg}" stroke="${palette.border}" />
    <text x="41" y="99.5" text-anchor="middle" fill="${palette.body}" font-family='${FONT_SANS}' font-size="10.5" font-weight="500">归还核验</text>

    <line x1="14" y1="122" x2="138" y2="122" stroke="${palette.divider}" stroke-width="1" />
    <text x="14" y="137" fill="${palette.muted}" font-family='${FONT_MONO}' font-size="9">Android + Docker API</text>
  </g>`;
}

/**
 * 渲染杂志风精选项目卡片（明暗独立双版，右侧嵌入真实 App/Web 截图）。
 */
export function renderFeaturedProjectCard(
  project,
  { theme = "dark", previewDataUri = null, releaseTag = null } = {}
) {
  const isDark = theme !== "light";
  const palette = isDark ? THEME_TOKENS.dark : THEME_TOKENS.light;
  const clipId = `preview-clip-${project.slug}-${theme}`;

  const cleanTag = String(releaseTag ?? "").trim().slice(0, 14);
  const tagWidth = cleanTag ? Math.max(40, Math.round(cleanTag.length * 6.0 + 12)) : 0;
  const releaseMarkup = cleanTag
    ? `<rect class="release-bg" x="${236 - tagWidth}" y="20" width="${tagWidth}" height="17" rx="4" />
  <text class="release-text" x="${236 - tagWidth / 2}" y="31.5" text-anchor="middle">${escapeXml(cleanTag)}</text>`
    : "";

  const rightVisual = previewDataUri
    ? `<g>
    <rect x="248" y="14" width="152" height="148" rx="8" fill="${palette.frameBg}" />
    <g clip-path="url(#${clipId})">
      <image x="248" y="14" width="152" height="148" preserveAspectRatio="xMidYMin slice" href="${escapeXml(previewDataUri)}" />
    </g>
    <rect x="248.5" y="14.5" width="151" height="147" rx="8" fill="none" stroke="${palette.border}" />
  </g>`
    : renderEquipTrackFlowDiagram(palette);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}" role="img" aria-labelledby="title description">
  <title id="title">${escapeXml(project.title)}</title>
  <desc id="description">${escapeXml([project.subtitle, ...(project.description ?? []), ...(project.techs ?? []), project.note].join("。"))}</desc>
  <defs>
    <clipPath id="${clipId}">
      <rect x="248.5" y="14.5" width="151" height="147" rx="8" />
    </clipPath>
  </defs>
  <style>
    .card { fill: ${palette.cardBg}; stroke: ${palette.border}; }
    .title { fill: ${palette.title}; font: 600 16.5px ${FONT_SANS}; letter-spacing: -0.2px; }
    .subtitle { fill: ${palette.accent}; font: 500 11px ${FONT_SANS}; }
    .body { fill: ${palette.body}; font: 400 11.5px ${FONT_SANS}; }
    .pill { fill: ${palette.pillBg}; }
    .pill-text { fill: ${palette.pillText}; font: 500 10px ${FONT_MONO}; }
    .release-bg { fill: ${palette.warmSoft}; }
    .release-text { fill: ${palette.warm}; font: 600 9.5px ${FONT_MONO}; }
    .note { fill: ${palette.muted}; font: 400 10.5px ${FONT_SANS}; }
  </style>

  <rect class="card" x="0.5" y="0.5" width="${CARD_WIDTH - 1}" height="${CARD_HEIGHT - 1}" rx="${CARD_RADIUS}" />
  <text class="title" x="20" y="34">${escapeXml(project.title)}</text>
  ${releaseMarkup}
  <text class="subtitle" x="20" y="53">${escapeXml(project.subtitle)}</text>
  <text class="body" x="20" y="79">${escapeXml(project.description[0])}</text>
  <text class="body" x="20" y="96">${escapeXml(project.description[1])}</text>
  ${renderPills(project.techs ?? [])}
  <text class="note" x="20" y="156">${escapeXml(project.note)}</text>
  ${rightVisual}
</svg>
`;
}

/**
 * 为每个精选项目生成明暗两套 SVG（Dawn Course 自动匹配深/浅真机课表截图）。
 */
export async function writeFeaturedProjectCards({
  outputDirectory,
  previewsDirectory,
  releases = {},
} = {}) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const output = outputDirectory
    ? path.resolve(outputDirectory)
    : path.resolve(scriptDir, "../assets/generated");
  const previewsDir = previewsDirectory
    ? path.resolve(previewsDirectory)
    : path.resolve(scriptDir, "../assets/previews");
  await fs.mkdir(output, { recursive: true });

  const writtenFiles = [];
  for (const project of FEATURED_PROJECTS) {
    const releaseTag = releases[project.slug] ?? releases[project.repo] ?? null;
    for (const theme of ["dark", "light"]) {
      const previewName = project.previews?.[theme];
      const previewDataUri = previewName
        ? await loadImageDataUri(path.join(previewsDir, previewName)).catch(() => null)
        : null;
      const targetPath = path.join(output, `featured-${project.slug}-${theme}.svg`);
      await fs.writeFile(
        targetPath,
        renderFeaturedProjectCard(project, { theme, previewDataUri, releaseTag }),
        "utf8"
      );
      writtenFiles.push(targetPath);
    }
  }

  return writtenFiles;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
const modulePath = fileURLToPath(import.meta.url);
if (invokedPath && invokedPath.toLowerCase() === modulePath.toLowerCase()) {
  await writeFeaturedProjectCards();
}
