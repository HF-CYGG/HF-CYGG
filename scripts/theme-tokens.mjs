import fs from "node:fs/promises";
import path from "node:path";

/**
 * 统一的自研 SVG 材质色板（Editorial Night Studio）。
 * 色值提取自窗边“夜喵”与深夜书桌插画：暗色为月光冷蓝 + 台灯暖琥珀，浅色为水彩暖纸白 + 晴空蓝。
 */

export const CARD_RADIUS = 10;

export const FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

export const FONT_MONO =
  'ui-monospace, SFMono-Regular, SF Mono, Menlo, Consolas, "Liberation Mono", monospace';

export const THEME_TOKENS = {
  light: {
    cardBg: "#faf9f5",
    cardSubtleBg: "#ffffff",
    border: "#e2dfd6",
    divider: "#ece8df",
    title: "#1f242b",
    body: "#343b45",
    muted: "#6c737f",
    accent: "#2d6bb3",
    accentSoft: "#e8f1fb",
    warm: "#c27b3c",
    warmSoft: "#f7ece0",
    pillBg: "#efece4",
    pillText: "#3a414b",
    track: "#ece8df",
    bar: "#2d6bb3",
    barWarm: "#c27b3c",
    scrim: "#faf9f5",
    frameBg: "#f2efe8",
  },
  dark: {
    cardBg: "#0d1117",
    cardSubtleBg: "#131922",
    border: "#26303d",
    divider: "#1e2733",
    title: "#eef2f7",
    body: "#d2dbe6",
    muted: "#8896a8",
    accent: "#74b3ff",
    accentSoft: "#162436",
    warm: "#e6a96b",
    warmSoft: "#281f17",
    pillBg: "#19212d",
    pillText: "#c9d4e2",
    track: "#1b2330",
    bar: "#74b3ff",
    barWarm: "#e6a96b",
    scrim: "#0d1117",
    frameBg: "#111720",
  },
};

/**
 * 转义写入 SVG 文本与属性的特殊字符，避免注入或 XML 破坏。
 */
export function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * 读取本地图片并编码为内联 Data URI，兼容 GitHub SVG 安全沙箱。
 */
export async function loadImageDataUri(imagePath) {
  const buffer = await fs.readFile(imagePath);
  const ext = path.extname(imagePath).toLowerCase();
  const mime =
    ext === ".png"
      ? "image/png"
      : ext === ".webp"
        ? "image/webp"
        : "image/jpeg";
  return `data:${mime};base64,${buffer.toString("base64")}`;
}
