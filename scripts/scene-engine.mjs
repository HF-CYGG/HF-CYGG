import fs from "node:fs/promises";
import path from "node:path";

import { loadImageDataUri } from "./theme-tokens.mjs";

/**
 * 按北京时间（UTC+8）划分 4 个自然天色时段；
 * 传入泰安实时日出/日落（{ sunriseHour, sunsetHour }）时按真实晨昏线动态划分。
 */
export function resolveTimePeriod(now = new Date(), sunTimes = null) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) {
    return "night";
  }
  const shifted = new Date(d.getTime() + 8 * 3600 * 1000);
  const cstFloat = shifted.getUTCHours() + shifted.getUTCMinutes() / 60;

  if (
    sunTimes &&
    typeof sunTimes.sunriseHour === "number" &&
    typeof sunTimes.sunsetHour === "number"
  ) {
    const dawnStart = sunTimes.sunriseHour - 0.75;
    const dayStart = sunTimes.sunriseHour + 1.5;
    const duskStart = sunTimes.sunsetHour - 0.75;
    const nightStart = sunTimes.sunsetHour + 1.0;
    if (cstFloat >= dawnStart && cstFloat < dayStart) return "dawn";
    if (cstFloat >= dayStart && cstFloat < duskStart) return "day";
    if (cstFloat >= duskStart && cstFloat < nightStart) return "dusk";
    return "night";
  }

  const cstHour = Math.floor(cstFloat);
  if (cstHour >= 5 && cstHour < 9) return "dawn";
  if (cstHour >= 9 && cstHour < 17) return "day";
  if (cstHour >= 17 && cstHour < 20) return "dusk";
  return "night";
}

/**
 * 将 Open-Meteo WMO 天气代码归类为 5 种视觉气象层。
 */
export function classifyWeatherKind(code) {
  const n = Number(code);
  if (Number.isNaN(n)) return "clear";
  if (n <= 1) return "clear";
  if (n === 2 || n === 3) return "cloudy";
  if (n === 45 || n === 48) return "fog";
  if (n >= 71 && n <= 77) return "snow";
  if ((n >= 51 && n <= 67) || (n >= 80 && n <= 99)) return "rain";
  return "cloudy";
}

/**
 * 按「精确时段+天气 > 昼夜桶+天气 > 精确时段 > 基础昼夜底图」优先级解析场景底图，
 * 返回 Base64 Data URI 及命中类型标记，便于叠加层按需避让重复调色。
 */
export async function resolveSceneAsset(
  assetsDir,
  slot,
  { timePeriod = "night", weatherKind = "clear", theme = "dark" } = {}
) {
  const isDaytime = timePeriod === "dawn" || timePeriod === "day";
  const bucket = isDaytime ? "day" : "night";
  const primaryFallback = isDaytime ? `${slot}-bg-light.jpg` : `${slot}-bg-dark.jpg`;
  const themeFallback = theme === "light" ? `${slot}-bg-light.jpg` : `${slot}-bg-dark.jpg`;
  const exts = ["jpg", "png", "webp"];
  const scenesDir = path.join(assetsDir, "scenes");

  const candidates = [];
  const pushSceneVariants = (stem, flags) => {
    for (const ext of exts) {
      candidates.push({
        filePath: path.join(scenesDir, `${stem}.${ext}`),
        matchedName: `${stem}.${ext}`,
        ...flags,
      });
    }
  };

  if (weatherKind && weatherKind !== "clear") {
    // 1. 精确时段 + 天气（如 hero-dawn-fog.jpg、hero-dusk-rain.jpg）
    pushSceneVariants(`${slot}-${timePeriod}-${weatherKind}`, {
      hasDedicatedPeriodArt: true,
      hasDedicatedWeatherArt: true,
    });
    // 2. 昼夜桶 + 天气（如 hero-night-rain.jpg 可自动复用覆盖黄昏与深夜雨景）
    if (bucket !== timePeriod) {
      pushSceneVariants(`${slot}-${bucket}-${weatherKind}`, {
        hasDedicatedPeriodArt: false,
        hasDedicatedWeatherArt: true,
      });
    }
  }

  // 3. 精确时段专属图（如 hero-dusk.jpg、hero-day.jpg）
  pushSceneVariants(`${slot}-${timePeriod}`, {
    hasDedicatedPeriodArt: true,
    hasDedicatedWeatherArt: false,
  });

  // 4. 基础昼夜底图回退
  candidates.push(
    {
      filePath: path.join(assetsDir, primaryFallback),
      matchedName: primaryFallback,
      hasDedicatedPeriodArt: false,
      hasDedicatedWeatherArt: false,
    },
    {
      filePath: path.join(assetsDir, themeFallback),
      matchedName: themeFallback,
      hasDedicatedPeriodArt: false,
      hasDedicatedWeatherArt: false,
    }
  );

  const seen = new Set();
  for (const item of candidates) {
    if (seen.has(item.filePath)) continue;
    seen.add(item.filePath);
    try {
      await fs.access(item.filePath);
      const dataUri = await loadImageDataUri(item.filePath);
      return {
        dataUri,
        matchedName: item.matchedName,
        hasDedicatedPeriodArt: item.hasDedicatedPeriodArt,
        hasDedicatedWeatherArt: item.hasDedicatedWeatherArt,
      };
    } catch {
      // 文件不存在则继续尝试下一个兜底路径
    }
  }

  return {
    dataUri: null,
    matchedName: null,
    hasDedicatedPeriodArt: false,
    hasDedicatedWeatherArt: false,
  };
}

/**
 * 兼容旧签名：直接返回匹配到的场景底图 Data URI。
 */
export async function resolveSceneBackground(assetsDir, slot, options = {}) {
  const asset = await resolveSceneAsset(assetsDir, slot, options);
  return asset.dataUri;
}

/**
 * 仅在未提供独立时段底图时，使用全画布平滑渐入的微弱环境氛围光（绝不在人物轮廓裁剪区内铺纯色块，避免露硬边）。
 */
function renderPeriodAtmosphere(slot, timePeriod, hasDedicatedPeriodArt = false) {
  if (hasDedicatedPeriodArt) {
    return { defs: "", ambientLayer: "" };
  }
  const h = slot === "footer" ? 152 : 210;

  if (timePeriod === "dusk") {
    const ambId = `dusk-tint-${slot}`;
    return {
      defs: `<linearGradient id="${ambId}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#e87a4a" stop-opacity="0" />
      <stop offset="52%" stop-color="#e87a4a" stop-opacity="0" />
      <stop offset="76%" stop-color="#e87a4a" stop-opacity="0.06" />
      <stop offset="100%" stop-color="#c96446" stop-opacity="0.10" />
    </linearGradient>`,
      ambientLayer: `<rect x="0" y="0" width="840" height="${h}" fill="url(#${ambId})" />`,
    };
  }

  if (timePeriod === "dawn") {
    const ambId = `dawn-tint-${slot}`;
    return {
      defs: `<linearGradient id="${ambId}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#2c4870" stop-opacity="0" />
      <stop offset="50%" stop-color="#2c4870" stop-opacity="0" />
      <stop offset="74%" stop-color="#2c4870" stop-opacity="0.07" />
      <stop offset="100%" stop-color="#3a5a85" stop-opacity="0.12" />
    </linearGradient>`,
      ambientLayer: `<rect x="0" y="0" width="840" height="${h}" fill="url(#${ambId})" />`,
    };
  }

  return { defs: "", ambientLayer: "" };
}

/**
 * 依据实测网格坐标生成精准窗玻璃裁剪多边形：
 * - 区分白昼（水彩宽窗 + 右侧小屋小窗）与夜色（双格木窗）两种真实构图；
 * - 严格绕开窗帘折边、木质窗框与夜喵头部/耳翼轮廓，杜绝雨雪穿模。
 */
function buildWindowClipShapes(slot, isNightLike) {
  if (slot === "footer") {
    return isNightLike
      ? `<polygon points="782,2 839,2 839,50 782,36" />`
      : `<polygon points="766,2 839,2 839,46 766,24" />`;
  }

  if (isNightLike) {
    return `<polygon points="554,2 622,2 622,138 526,152 526,96" />
      <polygon points="638,2 734,2 734,94 720,94 716,42 706,24 674,24 662,48 654,76 664,132 638,135" />`;
  }

  return `<polygon points="588,2 768,2 768,144 756,144 748,108 724,88 720,34 674,34 660,72 666,144 562,144 562,76" />
      <rect x="792" y="2" width="47" height="142" />`;
}

/**
 * 构建沉浸式三层景深雨景（远景细雨幕 + 中景渐变拖尾雨丝 + 玻璃粘滞滑落水痕 + 窗沿微雾）。
 * 全部采用互质周期与负 animation-delay，加载瞬间即为自然连贯雨幕。
 */
function buildImmersiveRain({ slot, isNightLike, hasDedicatedWeatherArt, suffix }) {
  const streakGradId = `wx-rain-streak-${suffix}`;
  const farGradId = `wx-rain-far-${suffix}`;
  const beadGradId = `wx-rain-bead-${suffix}`;
  const mistGradId = `wx-rain-mist-${suffix}`;
  const glassBlurId = `wx-rain-blur-${suffix}`;

  const mainColor = isNightLike ? "#b8d8ff" : "#5e7f9e";
  const tipColor = isNightLike ? "#e6f3ff" : "#96b6d4";
  const beadColor = isNightLike ? "#dceeff" : "#ffffff";
  const mistColor = isNightLike ? "#7da6cf" : "#b9cad8";
  // 已有专属手绘雨景底图时，略微降低叠加不透明度，让动态雨丝与画作融为一体
  const layerScale = hasDedicatedWeatherArt ? 0.72 : 1.0;

  const defs = `<linearGradient id="${streakGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${mainColor}" stop-opacity="0" />
      <stop offset="35%" stop-color="${mainColor}" stop-opacity="0.32" />
      <stop offset="86%" stop-color="${tipColor}" stop-opacity="0.88" />
      <stop offset="100%" stop-color="${tipColor}" stop-opacity="0" />
    </linearGradient>
    <linearGradient id="${farGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${mainColor}" stop-opacity="0" />
      <stop offset="55%" stop-color="${mainColor}" stop-opacity="0.42" />
      <stop offset="100%" stop-color="${mainColor}" stop-opacity="0" />
    </linearGradient>
    <radialGradient id="${beadGradId}" cx="35%" cy="30%" r="65%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.92" />
      <stop offset="55%" stop-color="${beadColor}" stop-opacity="0.45" />
      <stop offset="100%" stop-color="${mainColor}" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="${mistGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${mistColor}" stop-opacity="0" />
      <stop offset="100%" stop-color="${mistColor}" stop-opacity="${isNightLike ? "0.14" : "0.18"}" />
    </linearGradient>
    <filter id="${glassBlurId}" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="0.55" />
    </filter>`;

  const farSpecs =
    slot === "footer"
      ? [
          [788, 18, 1.18, -0.34],
          [798, 22, 1.37, -0.82],
          [809, 16, 1.11, -0.19],
          [820, 20, 1.29, -0.61],
          [832, 18, 1.43, -1.04],
        ]
      : isNightLike
        ? [
            [536, 22, 1.31, -0.22],
            [548, 18, 1.13, -0.78],
            [560, 24, 1.41, -0.45],
            [573, 20, 1.19, -1.02],
            [586, 26, 1.37, -0.14],
            [598, 19, 1.23, -0.66],
            [610, 23, 1.47, -0.91],
            [644, 20, 1.27, -0.33],
            [654, 17, 1.17, -0.84],
            [726, 21, 1.39, -0.52],
          ]
        : [
            [574, 22, 1.31, -0.22],
            [590, 18, 1.13, -0.78],
            [606, 24, 1.41, -0.45],
            [622, 20, 1.19, -1.02],
            [638, 25, 1.37, -0.14],
            [654, 19, 1.23, -0.66],
            [738, 22, 1.47, -0.91],
            [756, 18, 1.27, -0.33],
            [804, 21, 1.17, -0.84],
            [824, 24, 1.39, -0.52],
          ];

  const midSpecs =
    slot === "footer"
      ? [
          [784, 24, 0.75, 0.67, -0.18],
          [795, 30, 0.85, 0.83, -0.51],
          [807, 26, 0.72, 0.59, -0.37],
          [818, 32, 0.88, 0.77, -0.11],
          [830, 24, 0.74, 0.91, -0.68],
        ]
      : isNightLike
        ? [
            [542, 34, 0.8, 0.61, -0.14],
            [556, 28, 0.72, 0.79, -0.49],
            [569, 38, 0.88, 0.57, -0.31],
            [582, 30, 0.74, 0.89, -0.72],
            [595, 36, 0.84, 0.67, -0.23],
            [608, 26, 0.7, 0.83, -0.58],
            [618, 32, 0.78, 0.71, -0.09],
            [648, 30, 0.76, 0.63, -0.41],
            [688, 24, 0.72, 0.77, -0.19],
            [724, 28, 0.75, 0.85, -0.53],
          ]
        : [
            [578, 34, 0.8, 0.61, -0.14],
            [596, 28, 0.72, 0.79, -0.49],
            [612, 38, 0.88, 0.57, -0.31],
            [628, 30, 0.74, 0.89, -0.72],
            [644, 36, 0.84, 0.67, -0.23],
            [658, 26, 0.7, 0.83, -0.58],
            [736, 32, 0.78, 0.71, -0.09],
            [754, 28, 0.74, 0.63, -0.41],
            [802, 32, 0.8, 0.77, -0.19],
            [822, 28, 0.74, 0.85, -0.53],
          ];

  // 玻璃表面缓慢滑落的粘滞水痕路径（stick-slip 节奏）
  const rivuletSpecs =
    slot === "footer"
      ? [
          { d: "M792,2 q-1.2,12 0.8,24 t-0.6,18", x: 792, dur: 7.4, delay: -2.1 },
          { d: "M819,4 q1.4,14 -0.9,26 t0.7,18", x: 819, dur: 9.8, delay: -5.4 },
        ]
      : isNightLike
        ? [
            { d: "M552,14 q-1.8,24 1.2,48 t-1.4,44 t1.1,36", x: 552, dur: 8.6, delay: -1.9 },
            { d: "M588,10 q2.1,28 -1.4,54 t1.6,46 t-0.8,32", x: 588, dur: 11.4, delay: -6.2 },
            { d: "M612,20 q-1.4,22 1.1,44 t-1.2,42", x: 612, dur: 9.7, delay: -4.1 },
          ]
        : [
            { d: "M594,14 q-1.8,24 1.2,48 t-1.4,44 t1.1,34", x: 594, dur: 8.8, delay: -1.9 },
            { d: "M634,12 q2.0,28 -1.4,54 t1.5,46 t-0.8,30", x: 634, dur: 11.2, delay: -6.2 },
            { d: "M752,18 q-1.3,22 1.0,44 t-1.1,42", x: 752, dur: 9.6, delay: -4.1 },
          ];

  const farMarkup = farSpecs
    .map(
      ([x, len, dur, delay]) =>
        `<rect class="wx-rain wx-rain-far" x="${x}" y="-28" width="0.55" height="${len}" rx="0.28" fill="url(#${farGradId})" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
    )
    .join("\n      ");

  const midMarkup = midSpecs
    .map(
      ([x, len, w, dur, delay]) =>
        `<rect class="wx-rain wx-rain-mid" x="${x}" y="-44" width="${w}" height="${len}" rx="0.4" fill="url(#${streakGradId})" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
    )
    .join("\n      ");

  const rivuletMarkup = rivuletSpecs
    .map(
      ({ d, x, dur, delay }) =>
        `<path class="wx-rivulet" d="${d}" fill="none" stroke="${tipColor}" stroke-width="0.65" stroke-linecap="round" style="animation-duration:${dur}s;animation-delay:${delay}s" />
      <ellipse class="wx-bead" cx="${x}" cy="10" rx="1.05" ry="1.55" fill="url(#${beadGradId})" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
    )
    .join("\n      ");

  const backdrop = hasDedicatedWeatherArt
    ? ""
    : `<rect x="520" y="0" width="320" height="160" fill="${isNightLike ? "#0b1524" : "#6c8094"}" opacity="${isNightLike ? "0.16" : "0.11"}" />`;

  const sillMistY = slot === "footer" ? 20 : 108;
  const sillMistH = slot === "footer" ? 32 : 46;

  // 整体雨幕微倾 11°，保持与风向一致的真实雨丝角度
  const pivotX = slot === "footer" ? 810 : 650;
  const markup = `${backdrop}
    <g opacity="${(0.32 * layerScale).toFixed(2)}" filter="url(#${glassBlurId})" transform="rotate(11 ${pivotX} 60)">
      ${farMarkup}
    </g>
    <g opacity="${(0.76 * layerScale).toFixed(2)}" transform="rotate(11 ${pivotX} 60)">
      ${midMarkup}
    </g>
    <g opacity="${(0.72 * layerScale).toFixed(2)}">
      ${rivuletMarkup}
    </g>
    <rect x="520" y="${sillMistY}" width="320" height="${sillMistH}" fill="url(#${mistGradId})" />`;

  return { defs, markup };
}

/**
 * 构建沉浸式三层景深雪景（远景微雪 + 中景 S 型微风飘雪 + 近窗焦外柔光大雪花 + 窗角冷霜呼吸）。
 * 彻底摒弃硬边矢量圆点，全部使用径向柔和羽化 + 高斯焦外虚化 + 互质周期 + 负延迟。
 */
function buildImmersiveSnow({ slot, isNightLike, hasDedicatedWeatherArt, suffix }) {
  const softGradId = `wx-snow-soft-${suffix}`;
  const bokehGradId = `wx-snow-bokeh-${suffix}`;
  const bokehBlurId = `wx-snow-blur-${suffix}`;
  const frostGradId = `wx-snow-frost-${suffix}`;

  const coreColor = isNightLike ? "#eef6ff" : "#ffffff";
  const edgeColor = isNightLike ? "#b9d7f8" : "#dce9f5";
  const layerScale = hasDedicatedWeatherArt ? 0.82 : 1.0;

  const defs = `<radialGradient id="${softGradId}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${coreColor}" stop-opacity="0.96" />
      <stop offset="48%" stop-color="${coreColor}" stop-opacity="0.62" />
      <stop offset="100%" stop-color="${edgeColor}" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="${bokehGradId}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${coreColor}" stop-opacity="0.56" />
      <stop offset="52%" stop-color="${edgeColor}" stop-opacity="0.22" />
      <stop offset="100%" stop-color="${edgeColor}" stop-opacity="0" />
    </radialGradient>
    <filter id="${bokehBlurId}" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="1.35" />
    </filter>
    <radialGradient id="${frostGradId}" cx="0%" cy="100%" r="75%">
      <stop offset="0%" stop-color="#e3f1ff" stop-opacity="${isNightLike ? "0.18" : "0.24"}" />
      <stop offset="65%" stop-color="#c9e0f5" stop-opacity="0.04" />
      <stop offset="100%" stop-color="#c9e0f5" stop-opacity="0" />
    </radialGradient>`;

  // 远景微雪：小颗粒、低透明、极缓慢斜飘（11s-15s）
  const farFlakes =
    slot === "footer"
      ? [
          [786, 1.3, 12.1, -2.4],
          [802, 1.1, 14.3, -8.1],
          [818, 1.4, 11.7, -5.3],
          [832, 1.2, 13.9, -10.6],
        ]
      : isNightLike
        ? [
            [534, 1.3, 12.7, -1.8],
            [548, 1.1, 14.9, -9.4],
            [562, 1.5, 11.3, -4.6],
            [576, 1.2, 13.7, -7.2],
            [592, 1.4, 15.1, -11.8],
            [608, 1.1, 12.3, -3.1],
            [620, 1.3, 14.1, -6.5],
            [644, 1.2, 13.3, -8.9],
            [682, 1.3, 11.9, -2.2],
            [726, 1.4, 14.7, -10.1],
          ]
        : [
            [572, 1.4, 12.7, -1.8],
            [590, 1.2, 14.9, -9.4],
            [608, 1.5, 11.3, -4.6],
            [626, 1.3, 13.7, -7.2],
            [644, 1.5, 15.1, -11.8],
            [660, 1.2, 12.3, -3.1],
            [736, 1.4, 14.1, -6.5],
            [756, 1.3, 13.3, -8.9],
            [804, 1.4, 11.9, -2.2],
            [826, 1.5, 14.7, -10.1],
          ];

  // 中景飘雪：柔和雪绒、S 型正弦风摆（6.7s-9.7s）
  const midFlakes =
    slot === "footer"
      ? [
          [790, 2.2, "a", 7.1, -1.5],
          [806, 2.6, "b", 8.7, -4.9],
          [824, 2.1, "a", 6.5, -3.2],
        ]
      : isNightLike
        ? [
            [540, 2.3, "a", 7.3, -0.9],
            [556, 2.8, "b", 8.9, -5.2],
            [571, 2.1, "a", 6.7, -3.4],
            [586, 2.9, "b", 9.4, -7.6],
            [602, 2.4, "a", 7.9, -2.1],
            [616, 2.2, "b", 8.3, -6.3],
            [646, 2.5, "a", 7.1, -4.2],
            [700, 2.3, "b", 8.7, -1.7],
            [728, 2.6, "a", 9.1, -5.8],
          ]
        : [
            [578, 2.4, "a", 7.3, -0.9],
            [598, 2.9, "b", 8.9, -5.2],
            [616, 2.2, "a", 6.7, -3.4],
            [634, 3.0, "b", 9.4, -7.6],
            [652, 2.5, "a", 7.9, -2.1],
            [738, 2.4, "b", 8.3, -6.3],
            [758, 2.7, "a", 7.1, -4.2],
            [806, 2.5, "b", 8.7, -1.7],
            [828, 2.8, "a", 9.1, -5.8],
          ];

  // 近窗焦外大雪花（电影浅景深 Bokeh 感）
  const nearBokeh =
    slot === "footer"
      ? [
          [798, 5.2, 5.1, -1.7],
          [826, 6.0, 6.3, -4.2],
        ]
      : isNightLike
        ? [
            [552, 5.8, 5.3, -1.4],
            [596, 6.8, 6.1, -3.9],
            [648, 5.2, 4.9, -2.7],
          ]
        : [
            [592, 6.0, 5.3, -1.4],
            [642, 7.0, 6.1, -3.9],
            [814, 5.6, 4.9, -2.7],
          ];

  const farMarkup = farFlakes
    .map(
      ([cx, r, dur, delay]) =>
        `<circle class="wx-snow wx-snow-far" cx="${cx}" cy="-10" r="${r}" fill="url(#${softGradId})" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
    )
    .join("\n      ");

  const midMarkup = midFlakes
    .map(
      ([cx, r, curve, dur, delay]) =>
        `<circle class="wx-snow wx-snow-mid-${curve}" cx="${cx}" cy="-12" r="${r}" fill="url(#${softGradId})" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
    )
    .join("\n      ");

  const bokehMarkup = nearBokeh
    .map(
      ([cx, r, dur, delay]) =>
        `<circle class="wx-snow wx-snow-bokeh" cx="${cx}" cy="-18" r="${r}" fill="url(#${bokehGradId})" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
    )
    .join("\n      ");

  const backdrop = hasDedicatedWeatherArt
    ? ""
    : `<rect x="520" y="0" width="320" height="160" fill="${isNightLike ? "#132238" : "#8ba3ba"}" opacity="0.10" />`;

  const frostLayer = hasDedicatedWeatherArt
    ? ""
    : `<rect class="wx-frost" x="520" y="0" width="320" height="156" fill="url(#${frostGradId})" />`;

  const markup = `${backdrop}
    <g opacity="${(0.54 * layerScale).toFixed(2)}">
      ${farMarkup}
    </g>
    <g opacity="${(0.86 * layerScale).toFixed(2)}">
      ${midMarkup}
    </g>
    <g opacity="${(0.58 * layerScale).toFixed(2)}" filter="url(#${bokehBlurId})">
      ${bokehMarkup}
    </g>
    ${frostLayer}`;

  return { defs, markup };
}

// 提交脉搏 4 档视觉系数：由近期真实提交间隔联动茶杯热气浓度、飘散节奏与夜间台灯暖光（resting 仍保留一丝极淡余温）
const ACTIVITY_VISUAL_PROFILES = {
  warm: { steamOpacity: 1.0, steamSpeed: 0.88, lampOpacity: 1.12, lampRadius: 43 },
  steady: { steamOpacity: 0.82, steamSpeed: 1.0, lampOpacity: 1.0, lampRadius: 38 },
  quiet: { steamOpacity: 0.54, steamSpeed: 1.18, lampOpacity: 0.84, lampRadius: 34 },
  resting: { steamOpacity: 0.30, steamSpeed: 1.38, lampOpacity: 0.68, lampRadius: 30 },
};

function resolveActivityVisual(activityState) {
  return ACTIVITY_VISUAL_PROFILES[activityState] ?? ACTIVITY_VISUAL_PROFILES.steady;
}

/**
 * 构建室内热茶杯口的轻柔上升热气动效（随提交脉搏调节浓淡与节奏，resting 仍保留一丝极淡余温）：
 * - 按实测 4 套网格坐标精准锚定杯口中心；
 * - 仅使用纯 translate + opacity（避免 scaleX 引起锚点偏移），并预留充足高斯滤镜边界防止上升被裁切。
 */
function buildMugSteamLayer({ slot, isNightLike, suffix, activityState = "steady" }) {
  const steamGradId = `wx-steam-grad-${suffix}`;
  const steamBlurId = `wx-steam-blur-${suffix}`;
  const visual = resolveActivityVisual(activityState);

  // 实测杯口锚点（x: 杯口中心, y: 杯口上沿）
  const anchor =
    slot === "footer"
      ? isNightLike
        ? { x: 689, y: 63, h: 30 }
        : { x: 691, y: 53, h: 30 }
      : isNightLike
        ? { x: 614, y: 156, h: 28 }
        : { x: 636, y: 141, h: 28 };

  // 暗色夜图用暖灯映出的米白热气；浅色水彩纸面用略带对比度的柔雾灰白，并叠加提交脉搏浓淡系数
  const steamColor = isNightLike ? "#fff3dc" : "#c7c0b4";
  const basePeak = isNightLike ? 0.78 : 0.62;
  const baseMid = isNightLike ? 0.42 : 0.34;
  const peakOpacity = (basePeak * visual.steamOpacity).toFixed(2);
  const midOpacity = (baseMid * visual.steamOpacity).toFixed(2);

  const defs = `<linearGradient id="${steamGradId}" x1="0%" y1="100%" x2="0%" y2="0%">
      <stop offset="0%" stop-color="${steamColor}" stop-opacity="0" />
      <stop offset="25%" stop-color="${steamColor}" stop-opacity="${peakOpacity}" />
      <stop offset="68%" stop-color="${steamColor}" stop-opacity="${midOpacity}" />
      <stop offset="100%" stop-color="${steamColor}" stop-opacity="0" />
    </linearGradient>
    <filter id="${steamBlurId}" x="-120%" y="-160%" width="340%" height="420%">
      <feGaussianBlur stdDeviation="1.25" />
    </filter>`;

  const { x, y, h } = anchor;
  const speed = visual.steamSpeed;
  const wisps = [
    {
      d: `M${x - 4},${y} C${x - 9},${y - h * 0.36} ${x + 4},${y - h * 0.68} ${x - 2},${y - h}`,
      w: 3.0,
      cls: "wx-steam-a",
      dur: Number((4.4 * speed).toFixed(2)),
      delay: -0.8,
    },
    {
      d: `M${x + 3},${y - 1} C${x + 8},${y - h * 0.38} ${x - 3},${y - h * 0.72} ${x + 3},${y - h * 1.04}`,
      w: 2.6,
      cls: "wx-steam-b",
      dur: Number((5.5 * speed).toFixed(2)),
      delay: -2.9,
    },
    {
      d: `M${x},${y - 2} C${x - 4},${y - h * 0.42} ${x + 5},${y - h * 0.78} ${x - 1},${y - h * 0.94}`,
      w: 3.4,
      cls: "wx-steam-a",
      dur: Number((6.7 * speed).toFixed(2)),
      delay: -4.6,
    },
  ];

  const paths = wisps
    .map(
      ({ d, w, cls, dur, delay }) =>
        `<path class="wx-steam ${cls}" d="${d}" fill="none" stroke="url(#${steamGradId})" stroke-width="${w}" stroke-linecap="round" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
    )
    .join("\n    ");

  const resolvedState = ACTIVITY_VISUAL_PROFILES[activityState] ? activityState : "steady";
  return {
    defs,
    markup: `<g filter="url(#${steamBlurId})" data-activity="${resolvedState}" aria-hidden="true">
    ${paths}
  </g>`,
  };
}

/**
 * 生成窗玻璃区域内的实时气象 SVG 动画层（纯 CSS @keyframes，支持 prefers-reduced-motion）。
 */
export function renderWeatherOverlay({
  slot = "hero",
  timePeriod = "night",
  weatherKind = "clear",
  theme = "dark",
  hasDedicatedPeriodArt = false,
  hasDedicatedWeatherArt = false,
  activityState = "steady",
} = {}) {
  const isNightLike = timePeriod === "night" || timePeriod === "dusk";
  const suffix = `${slot}-${theme}`;
  const clipId = `window-weather-clip-${suffix}`;
  const periodAtmo = renderPeriodAtmosphere(slot, timePeriod, hasDedicatedPeriodArt);
  const clipShapes = buildWindowClipShapes(slot, isNightLike);

  const fallY = slot === "footer" ? 68 : 178;

  const css = `
    @keyframes rain-streak-fall {
      0% { transform: translateY(0); opacity: 0; }
      10% { opacity: 0.92; }
      86% { opacity: 0.78; }
      100% { transform: translateY(${fallY + 26}px); opacity: 0; }
    }
    @keyframes glass-rivulet {
      0% { stroke-dasharray: 0 180; stroke-dashoffset: 0; opacity: 0; }
      14% { stroke-dasharray: 18 180; stroke-dashoffset: -4; opacity: 0.52; }
      38% { stroke-dasharray: 28 180; stroke-dashoffset: -26; opacity: 0.45; }
      62% { stroke-dasharray: 36 180; stroke-dashoffset: -64; opacity: 0.36; }
      88% { stroke-dasharray: 22 180; stroke-dashoffset: -124; opacity: 0.18; }
      100% { stroke-dasharray: 8 180; stroke-dashoffset: -158; opacity: 0; }
    }
    @keyframes glass-bead-slip {
      0% { transform: translate(0, 0); opacity: 0; }
      12% { transform: translate(-0.6px, ${Math.round(fallY * 0.12)}px); opacity: 0.78; }
      34% { transform: translate(0.8px, ${Math.round(fallY * 0.24)}px); opacity: 0.74; }
      46% { transform: translate(0.3px, ${Math.round(fallY * 0.46)}px); opacity: 0.68; }
      70% { transform: translate(-0.9px, ${Math.round(fallY * 0.58)}px); opacity: 0.56; }
      92% { transform: translate(0.5px, ${Math.round(fallY * 0.88)}px); opacity: 0.3; }
      100% { transform: translate(0.2px, ${fallY}px); opacity: 0; }
    }
    @keyframes snow-far-drift {
      0% { transform: translate(0, 0); opacity: 0; }
      12% { opacity: 0.85; }
      50% { transform: translate(11px, ${Math.round(fallY * 0.52)}px); opacity: 0.75; }
      88% { opacity: 0.65; }
      100% { transform: translate(20px, ${fallY}px); opacity: 0; }
    }
    @keyframes snow-sway-a {
      0% { transform: translate(0, 0); opacity: 0; }
      10% { opacity: 0.92; }
      28% { transform: translate(9px, ${Math.round(fallY * 0.28)}px); }
      54% { transform: translate(-5px, ${Math.round(fallY * 0.54)}px); opacity: 0.86; }
      78% { transform: translate(11px, ${Math.round(fallY * 0.78)}px); }
      90% { opacity: 0.72; }
      100% { transform: translate(4px, ${fallY}px); opacity: 0; }
    }
    @keyframes snow-sway-b {
      0% { transform: translate(0, 0); opacity: 0; }
      10% { opacity: 0.9; }
      26% { transform: translate(-8px, ${Math.round(fallY * 0.26)}px); }
      52% { transform: translate(8px, ${Math.round(fallY * 0.52)}px); opacity: 0.82; }
      76% { transform: translate(-4px, ${Math.round(fallY * 0.76)}px); }
      90% { opacity: 0.68; }
      100% { transform: translate(6px, ${fallY}px); opacity: 0; }
    }
    @keyframes snow-bokeh-pass {
      0% { transform: translate(0, 0); opacity: 0; }
      14% { opacity: 0.72; }
      52% { transform: translate(14px, ${Math.round(fallY * 0.54)}px); opacity: 0.62; }
      86% { opacity: 0.48; }
      100% { transform: translate(26px, ${fallY + 18}px); opacity: 0; }
    }
    @keyframes frost-breath {
      0%, 100% { opacity: 0.65; }
      50% { opacity: 1; }
    }
    @keyframes cloud-drift {
      0%, 100% { transform: translateX(-8px); }
      50% { transform: translateX(12px); }
    }
    @keyframes star-twinkle {
      0%, 100% { opacity: 0.24; }
      50% { opacity: 0.92; }
    }
    @keyframes lamp-glow {
      0%, 100% { opacity: 0.24; }
      50% { opacity: 0.4; }
    }
    @keyframes steam-rise-a {
      0% { transform: translate(0, 4px); opacity: 0; }
      18% { opacity: 0.92; }
      56% { transform: translate(-3.5px, -9px); opacity: 0.68; }
      100% { transform: translate(2.5px, -22px); opacity: 0; }
    }
    @keyframes steam-rise-b {
      0% { transform: translate(0, 3px); opacity: 0; }
      20% { opacity: 0.86; }
      58% { transform: translate(3.5px, -10px); opacity: 0.6; }
      100% { transform: translate(-2.5px, -23px); opacity: 0; }
    }
    .wx-rain { animation: rain-streak-fall 0.85s linear infinite; }
    .wx-rivulet { animation: glass-rivulet 9.5s ease-in-out infinite; }
    .wx-bead { animation: glass-bead-slip 9.5s ease-in-out infinite; }
    .wx-snow-far { animation: snow-far-drift 13s linear infinite; }
    .wx-snow-mid-a { animation: snow-sway-a 7.8s ease-in-out infinite; }
    .wx-snow-mid-b { animation: snow-sway-b 8.6s ease-in-out infinite; }
    .wx-snow-bokeh { animation: snow-bokeh-pass 5.6s ease-in-out infinite; }
    .wx-frost { animation: frost-breath 7.5s ease-in-out infinite; }
    .wx-cloud { animation: cloud-drift 18s ease-in-out infinite; }
    .wx-star { animation: star-twinkle 4.3s ease-in-out infinite; }
    .wx-lamp { animation: lamp-glow 4.8s ease-in-out infinite; }
    .wx-steam-a { animation: steam-rise-a 4.8s ease-in-out infinite; }
    .wx-steam-b { animation: steam-rise-b 5.7s ease-in-out infinite; }
    @media (prefers-reduced-motion: reduce) {
      .wx-rain, .wx-rivulet, .wx-bead, .wx-snow, .wx-frost, .wx-cloud, .wx-star, .wx-lamp, .wx-steam { animation: none !important; }
    }`;

  let weatherElements = "";
  let extraDefs = "";

  if (weatherKind === "rain") {
    const rain = buildImmersiveRain({ slot, isNightLike, hasDedicatedWeatherArt, suffix });
    extraDefs += rain.defs;
    weatherElements = rain.markup;
  } else if (weatherKind === "snow") {
    const snow = buildImmersiveSnow({ slot, isNightLike, hasDedicatedWeatherArt, suffix });
    extraDefs += snow.defs;
    weatherElements = snow.markup;
  } else if (weatherKind === "fog") {
    const fogGradId = `wx-fog-${suffix}`;
    const fogBlurId = `wx-fog-blur-${suffix}`;
    const fogColor = isNightLike ? "#8da3bc" : "#f2f5f7";
    const fogMid = hasDedicatedWeatherArt ? "0.14" : isNightLike ? "0.26" : "0.38";
    const fogBot = hasDedicatedWeatherArt ? "0.24" : isNightLike ? "0.42" : "0.54";
    extraDefs += `<linearGradient id="${fogGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${fogColor}" stop-opacity="0.03" />
      <stop offset="58%" stop-color="${fogColor}" stop-opacity="${fogMid}" />
      <stop offset="100%" stop-color="${fogColor}" stop-opacity="${fogBot}" />
    </linearGradient>
    <filter id="${fogBlurId}" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="5.5" />
    </filter>`;
    const ribbonY = slot === "footer" ? 18 : 112;
    const fogBackdrop = hasDedicatedWeatherArt
      ? ""
      : `<rect x="515" y="0" width="330" height="156" fill="url(#${fogGradId})" />`;
    weatherElements = `${fogBackdrop}
    <ellipse class="wx-cloud" cx="${slot === "footer" ? 804 : 604}" cy="${ribbonY}" rx="${slot === "footer" ? 38 : 56}" ry="${slot === "footer" ? 11 : 18}" fill="${fogColor}" opacity="${hasDedicatedWeatherArt ? "0.22" : "0.34"}" filter="url(#${fogBlurId})" style="animation-duration:19s;animation-delay:-4s" />
    <ellipse class="wx-cloud" cx="${slot === "footer" ? 824 : 812}" cy="${ribbonY + 8}" rx="${slot === "footer" ? 32 : 38}" ry="${slot === "footer" ? 9 : 14}" fill="${fogColor}" opacity="${hasDedicatedWeatherArt ? "0.18" : "0.26"}" filter="url(#${fogBlurId})" style="animation-duration:25s;animation-delay:-11s" />`;
  } else if (weatherKind === "cloudy") {
    const cloudBlurId = `wx-cloud-blur-${suffix}`;
    const cloudColor = isNightLike ? "#6f859e" : "#96a6b5";
    extraDefs += `<filter id="${cloudBlurId}" x="-25%" y="-25%" width="150%" height="150%">
      <feGaussianBlur stdDeviation="4.8" />
    </filter>`;
    const cloudBackdrop = hasDedicatedWeatherArt
      ? ""
      : `<rect x="520" y="0" width="320" height="156" fill="${isNightLike ? "#0f1722" : "#7c8c9c"}" opacity="0.09" />`;
    weatherElements = `${cloudBackdrop}
    <ellipse class="wx-cloud" cx="${slot === "footer" ? 804 : 596}" cy="${slot === "footer" ? 16 : 30}" rx="${slot === "footer" ? 30 : 48}" ry="${slot === "footer" ? 9 : 13}" fill="${cloudColor}" opacity="${hasDedicatedWeatherArt ? "0.14" : "0.22"}" filter="url(#${cloudBlurId})" style="animation-duration:21s;animation-delay:-5s" />
    <ellipse class="wx-cloud" cx="${slot === "footer" ? 824 : 656}" cy="${slot === "footer" ? 26 : 46}" rx="${slot === "footer" ? 24 : 38}" ry="${slot === "footer" ? 8 : 11}" fill="${cloudColor}" opacity="${hasDedicatedWeatherArt ? "0.10" : "0.17"}" filter="url(#${cloudBlurId})" style="animation-duration:27s;animation-delay:-13s" />`;
  } else if (weatherKind === "clear" && isNightLike && slot === "hero") {
    // 晴夜窗外点缀轻柔十字星芒（互质周期 + 负延迟）
    const stars = [
      [564, 24, 2.2, "#eef5ff", 3.7, -0.8],
      [602, 16, 1.9, "#ffe9c4", 5.1, -2.4],
      [614, 42, 1.6, "#dceaff", 4.3, -1.5],
      [652, 18, 2.0, "#eef5ff", 6.1, -3.7],
      [726, 20, 1.7, "#ffe9c4", 4.9, -2.1],
    ];
    weatherElements = stars
      .map(
        ([x, y, s, color, dur, delay]) =>
          `<path class="wx-star" d="M${x},${y - s} Q${x},${y} ${x + s},${y} Q${x},${y} ${x},${y + s} Q${x},${y} ${x - s},${y} Q${x},${y} ${x},${y - s} Z" fill="${color}" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
      )
      .join("\n    ");
  }

  // 深夜/黄昏书桌台灯灯泡处柔和呼吸暖光（随提交脉搏微调光晕半径与暖度）
  const activityVisual = resolveActivityVisual(activityState);
  let lampGlowMarkup = "";
  if (slot === "footer" && isNightLike) {
    const lampGradId = `footer-lamp-glow-${theme}`;
    const coreOp = Math.min(0.96, 0.88 * activityVisual.lampOpacity).toFixed(2);
    const midOp = Math.min(0.42, 0.28 * activityVisual.lampOpacity).toFixed(2);
    const deskOp = Math.min(0.30, 0.22 * activityVisual.lampOpacity).toFixed(2);
    extraDefs += `<radialGradient id="${lampGradId}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#ffd996" stop-opacity="${coreOp}" />
      <stop offset="55%" stop-color="#e6a96b" stop-opacity="${midOp}" />
      <stop offset="100%" stop-color="#e6a96b" stop-opacity="0" />
    </radialGradient>`;
    lampGlowMarkup = `<circle class="wx-lamp" cx="720" cy="30" r="${activityVisual.lampRadius}" fill="url(#${lampGradId})" />
  <ellipse class="wx-lamp" cx="716" cy="76" rx="52" ry="18" fill="url(#${lampGradId})" style="opacity:${deskOp}" />`;
  }

  const steamLayer = buildMugSteamLayer({ slot, isNightLike, suffix, activityState });
  extraDefs += `\n    ${steamLayer.defs}`;

  return {
    defs: `<clipPath id="${clipId}">
      ${clipShapes}
    </clipPath>
    ${periodAtmo.defs}
    ${extraDefs}`,
    css,
    markup: `${periodAtmo.ambientLayer}
  <g clip-path="url(#${clipId})" aria-hidden="true">
    ${weatherElements}
  </g>
  ${steamLayer.markup}
  ${lampGlowMarkup}`,
  };
}
