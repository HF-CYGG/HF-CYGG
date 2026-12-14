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

const WIDTH = 840;
const HEIGHT = 128;

/**
 * 判断北京时间小时数是否属于深夜时段（22:00–04:59）。
 */
export function isNightHour(hour) {
  return hour >= 22 || hour < 5;
}

/**
 * 按北京时间（UTC+8）统计 0–23 每个小时的提交分布、峰值小时与深夜占比。
 */
export function computeHourlyDistribution(commits = []) {
  const buckets = new Array(24).fill(0);
  let total = 0;
  let nightTotal = 0;

  for (const commit of commits) {
    const d = new Date(commit?.date);
    if (Number.isNaN(d.getTime())) continue;
    const cstHour = (d.getUTCHours() + 8) % 24;
    buckets[cstHour] += 1;
    total += 1;
    if (isNightHour(cstHour)) {
      nightTotal += 1;
    }
  }

  let peakHour = 0;
  let peakCount = 0;
  for (let h = 0; h < 24; h += 1) {
    if (buckets[h] > peakCount) {
      peakCount = buckets[h];
      peakHour = h;
    }
  }

  return {
    buckets,
    total,
    nightTotal,
    nightRatio: total > 0 ? Math.round((nightTotal / total) * 100) : 0,
    peakHour,
    peakCount,
  };
}

/**
 * 将点集转换为平滑的三次贝塞尔路径（单调限幅 Catmull-Rom），避免尖刺过冲跌破地平线。
 */
function buildSmoothCurvePath(points, baseY) {
  if (points.length === 0) return "";
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.min(baseY, Math.max(40, p1.y + (p2.y - p0.y) / 6));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.min(baseY, Math.max(40, p2.y - (p3.y - p1.y) / 6));

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

/**
 * 计算北京时间的小数小时（0..24），用于在天球轨道上定位当前实时光点。
 */
function getCstFloatHour(now) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) return 0;
  const shifted = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  return shifted.getUTCHours() + shifted.getUTCMinutes() / 60;
}

/**
 * 渲染「24h 昼夜星轨光带」SVG（明暗独立双版）：
 * - 平滑光轨波形由真实 24 小时提交频次生成，深夜自然呈暖琥珀色，白昼呈月光蓝；
 * - 活跃小时点亮带柔和光晕的星点，自动标注最高峰值；
 * - 背景叠加昼夜天球轨迹，并将当前北京时间对应的日/月光点实时落在轨道上。
 */
export function renderNightRhythmSvg(
  commits = [],
  { theme = "dark", now = new Date() } = {}
) {
  const isDark = theme !== "light";
  const palette = isDark ? THEME_TOKENS.dark : THEME_TOKENS.light;
  const dist = computeHourlyDistribution(commits);
  const maxVal = Math.max(dist.peakCount, 1);

  const leftX = 32;
  const rightX = 808;
  const plotW = rightX - leftX;
  const baseY = 98;
  const maxAmp = 44;

  const hourToX = (h) => leftX + (h / 23) * plotW;
  const orbitY = (h) => 70 + 18 * Math.cos((Math.PI * 2 * h) / 24);

  // 1. 背景昼夜天球虚线轨道
  const orbitPoints = Array.from({ length: 49 }, (_, i) => {
    const h = (i / 48) * 23;
    return `${i === 0 ? "M" : "L"} ${hourToX(h).toFixed(1)} ${orbitY(h).toFixed(1)}`;
  }).join(" ");

  // 2. 当前北京时间在天球轨道上的实时光点
  const cstFloat = Math.min(23, getCstFloatHour(now));
  const nowX = hourToX(cstFloat);
  const nowY = orbitY(cstFloat);
  const nowIsNight = isNightHour(Math.floor(cstFloat));
  const nowClock = `${String(Math.floor(cstFloat)).padStart(2, "0")}:${String(
    Math.floor((cstFloat % 1) * 60)
  ).padStart(2, "0")}`;

  // 3. 24 小时真实提交数据点与平滑光轨曲线
  const dataPoints = dist.buckets.map((count, hour) => ({
    hour,
    count,
    x: hourToX(hour),
    y: count === 0 ? baseY : baseY - Math.max(8, (count / maxVal) * maxAmp),
  }));

  const strokePath = buildSmoothCurvePath(dataPoints, baseY);
  const areaPath = `${strokePath} L ${rightX} ${baseY} L ${leftX} ${baseY} Z`;

  // 4. 在有提交的时刻点亮星点与柔和光晕
  const starNodes = dataPoints
    .filter((pt) => pt.count > 0)
    .map((pt) => {
      const night = isNightHour(pt.hour);
      const color = night ? palette.warm : palette.accent;
      const rCore = +(2.2 + (pt.count / maxVal) * 1.8).toFixed(1);
      const rHalo = +(rCore * 2.5).toFixed(1);
      return `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${rHalo}" fill="${color}" opacity="${isDark ? "0.22" : "0.18"}" />
  <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${rCore}" fill="${color}" />`;
    })
    .join("\n  ");

  // 5. 峰值标注（仅在有真实提交数据时渲染）
  let peakMarkup = "";
  if (dist.total > 0) {
    const peakPt = dataPoints[dist.peakHour];
    const peakColor = isNightHour(peakPt.hour) ? palette.warm : palette.accent;
    const peakLabel = `${String(peakPt.hour).padStart(2, "0")}:00`;
    const anchor = peakPt.x > 740 ? "end" : peakPt.x < 90 ? "start" : "middle";
    peakMarkup = `<line x1="${peakPt.x.toFixed(1)}" y1="${(peakPt.y - 6).toFixed(1)}" x2="${peakPt.x.toFixed(1)}" y2="${(peakPt.y - 14).toFixed(1)}" stroke="${peakColor}" stroke-width="1" opacity="0.7" />
  <text class="peak-label" x="${peakPt.x.toFixed(1)}" y="${(peakPt.y - 17).toFixed(1)}" text-anchor="${anchor}" fill="${peakColor}">${peakLabel}</text>`;
  }

  // 6. 晨昏线与底部刻度
  const dawnX = hourToX(6).toFixed(1);
  const duskX = hourToX(18).toFixed(1);
  const tickItems = [
    [0, "00:00 午夜", "start"],
    [6, "06:00 破晓", "middle"],
    [12, "12:00 正午", "middle"],
    [18, "18:00 日落", "middle"],
    [23, "23:00 深夜", "end"],
  ]
    .map(
      ([h, label, anchor]) =>
        `<text class="tick" x="${hourToX(h).toFixed(1)}" y="114" text-anchor="${anchor}">${label}</text>`
    )
    .join("\n  ");

  const metaRight =
    dist.total > 0
      ? `深夜 ${dist.nightRatio}%    峰值 ${String(dist.peakHour).padStart(2, "0")}:00    此刻 ${nowClock}`
      : `此刻 ${nowClock}    暂无近期提交样本`;

  const gradStrokeId = `rhythm-stroke-${theme}`;
  const gradFillId = `rhythm-fill-${theme}`;
  const maskVertId = `rhythm-fade-${theme}`;
  const areaMaskId = `rhythm-mask-${theme}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="title description">
  <title id="title">24h 昼夜提交星轨（UTC+8）</title>
  <desc id="description">${escapeXml(`按北京时间绘制的 24 小时提交星轨光带，${metaRight}`)}</desc>
  <defs>
    <!-- 沿 24 小时水平渐变：00-05 暖琥珀 -> 06-21 月光蓝 -> 22-23 暖琥珀 -->
    <linearGradient id="${gradStrokeId}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${palette.warm}" />
      <stop offset="20%" stop-color="${palette.warm}" />
      <stop offset="28%" stop-color="${palette.accent}" />
      <stop offset="86%" stop-color="${palette.accent}" />
      <stop offset="93%" stop-color="${palette.warm}" />
      <stop offset="100%" stop-color="${palette.warm}" />
    </linearGradient>
    <linearGradient id="${gradFillId}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${palette.warm}" stop-opacity="${isDark ? "0.34" : "0.26"}" />
      <stop offset="20%" stop-color="${palette.warm}" stop-opacity="${isDark ? "0.30" : "0.22"}" />
      <stop offset="28%" stop-color="${palette.accent}" stop-opacity="${isDark ? "0.26" : "0.20"}" />
      <stop offset="86%" stop-color="${palette.accent}" stop-opacity="${isDark ? "0.26" : "0.20"}" />
      <stop offset="93%" stop-color="${palette.warm}" stop-opacity="${isDark ? "0.32" : "0.24"}" />
      <stop offset="100%" stop-color="${palette.warm}" stop-opacity="${isDark ? "0.34" : "0.26"}" />
    </linearGradient>
    <linearGradient id="${maskVertId}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="1" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.04" />
    </linearGradient>
    <mask id="${areaMaskId}">
      <rect x="${leftX}" y="40" width="${plotW}" height="${baseY - 40}" fill="url(#${maskVertId})" />
    </mask>
  </defs>
  <style>
    .card { fill: ${palette.cardBg}; stroke: ${palette.border}; }
    .title { fill: ${palette.title}; font: 600 13px ${FONT_SANS}; }
    .tz { fill: ${palette.muted}; font: 400 10px ${FONT_MONO}; }
    .meta { fill: ${palette.muted}; font: 500 10.5px ${FONT_MONO}; }
    .tick { fill: ${palette.muted}; font: 400 9.5px ${FONT_MONO}; }
    .peak-label { font: 600 9.5px ${FONT_MONO}; }
  </style>

  <rect class="card" x="0.5" y="0.5" width="${WIDTH - 1}" height="${HEIGHT - 1}" rx="${CARD_RADIUS}" />

  <text class="title" x="24" y="25">24h 昼夜星轨</text>
  <text class="tz" x="114" y="25">UTC+8</text>
  <text class="meta" x="816" y="25" text-anchor="end">${escapeXml(metaRight)}</text>

  <!-- 晨昏分隔虚线与天球弧线 -->
  <line x1="${dawnX}" y1="42" x2="${dawnX}" y2="${baseY}" stroke="${palette.divider}" stroke-width="1" stroke-dasharray="2 3" />
  <line x1="${duskX}" y1="42" x2="${duskX}" y2="${baseY}" stroke="${palette.divider}" stroke-width="1" stroke-dasharray="2 3" />
  <path d="${orbitPoints}" fill="none" stroke="${palette.border}" stroke-width="1" stroke-dasharray="3 4" opacity="0.7" />

  <!-- 地平基准线 -->
  <line x1="${leftX}" y1="${baseY}" x2="${rightX}" y2="${baseY}" stroke="${palette.divider}" stroke-width="1" />

  <!-- 实时当前时刻在天球轨道上的日/月微光点 -->
  <circle cx="${nowX.toFixed(1)}" cy="${nowY.toFixed(1)}" r="6" fill="${nowIsNight ? palette.warm : palette.accent}" opacity="0.18" />
  <circle cx="${nowX.toFixed(1)}" cy="${nowY.toFixed(1)}" r="2.6" fill="none" stroke="${nowIsNight ? palette.warm : palette.accent}" stroke-width="1.3" />

  <!-- 提交光轨面积与平滑描边 -->
  <path d="${areaPath}" fill="url(#${gradFillId})" mask="url(#${areaMaskId})" />
  <path d="${strokePath}" fill="none" stroke="url(#${gradStrokeId})" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />

  <!-- 活跃星点与峰值标注 -->
  ${starNodes}
  ${peakMarkup}
  ${tickItems}
</svg>
`;
}

/**
 * 写入明暗双版 24 小时昼夜星轨 SVG。
 */
export async function writeNightRhythmSvgs(commits = [], outputDirectory, now = new Date()) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const output = outputDirectory
    ? path.resolve(outputDirectory)
    : path.resolve(scriptDir, "../assets/generated");
  await fs.mkdir(output, { recursive: true });

  const darkPath = path.join(output, "night-rhythm-dark.svg");
  const lightPath = path.join(output, "night-rhythm-light.svg");

  await Promise.all([
    fs.writeFile(darkPath, renderNightRhythmSvg(commits, { theme: "dark", now }), "utf8"),
    fs.writeFile(lightPath, renderNightRhythmSvg(commits, { theme: "light", now }), "utf8"),
  ]);

  return [darkPath, lightPath];
}
