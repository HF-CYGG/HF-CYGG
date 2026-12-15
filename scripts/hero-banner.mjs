import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  renderWeatherOverlay,
  resolveSceneAsset,
  resolveTimePeriod,
} from "./scene-engine.mjs";
import {
  CARD_RADIUS,
  FONT_MONO,
  FONT_SANS,
  THEME_TOKENS,
  escapeXml,
} from "./theme-tokens.mjs";

// 与 1024x256 源图保持精准 4:1，零变形完整保留窗边插画
const HERO_WIDTH = 840;
const HERO_HEIGHT = 210;

// 底部书桌尾封采用更克制的窄画幅，首尾视觉形成轻重节奏
const FOOTER_WIDTH = 840;
const FOOTER_HEIGHT = 152;

export const HERO_CONFIG = {
  name: "夜喵cats",
  handle: "@HF-CYGG",
  lines: [
    "平时写点代码，拍点照片，飞飞无人机。",
    "深夜修 bug 的时候，有“他”一直陪着我。",
  ],
  roleLine: "Android / Web / 端侧 AI",
};

export const FOOTER_CONFIG = {
  headline: "漫漫长夜，慢慢写代码。",
  fallbackSubline: "平时写点代码，拍点照片，飞飞无人机。",
};

/**
 * 渲染杂志封面风 Hero Banner（明暗独立双版），联动泰安时段底图与窗内实时气象层。
 */
export function renderHeroBanner({
  theme = "dark",
  config = HERO_CONFIG,
  profileStatus = null,
  timePeriod = "night",
  weatherKind = "clear",
  activityState = "steady",
  backgroundDataUri = null,
  hasDedicatedPeriodArt = false,
  hasDedicatedWeatherArt = false,
} = {}) {
  const isDark = theme !== "light";
  const palette = isDark ? THEME_TOKENS.dark : THEME_TOKENS.light;
  const clipId = `hero-clip-${theme}`;
  const scrimId = `hero-scrim-${theme}`;
  const isDayScene = timePeriod === "dawn" || timePeriod === "day";
  // 当主题与实况昼夜相反时（如暗色 GitHub 看泰安白天），采用多段缓动遮罩保持左侧纯净底色并丝滑羽化到窗帘处
  const crossTone = (isDark && isDayScene) || (!isDark && !isDayScene);
  const scrimStops = crossTone
    ? `<stop offset="0%" stop-color="${palette.scrim}" stop-opacity="0.99" />
      <stop offset="34%" stop-color="${palette.scrim}" stop-opacity="0.96" />
      <stop offset="44%" stop-color="${palette.scrim}" stop-opacity="0.78" />
      <stop offset="52%" stop-color="${palette.scrim}" stop-opacity="0.40" />
      <stop offset="60%" stop-color="${palette.scrim}" stop-opacity="0.10" />
      <stop offset="66%" stop-color="${palette.scrim}" stop-opacity="0" />`
    : `<stop offset="0%" stop-color="${palette.scrim}" stop-opacity="${isDark ? "0.84" : "0.86"}" />
      <stop offset="38%" stop-color="${palette.scrim}" stop-opacity="${isDark ? "0.62" : "0.68"}" />
      <stop offset="50%" stop-color="${palette.scrim}" stop-opacity="${isDark ? "0.24" : "0.30"}" />
      <stop offset="60%" stop-color="${palette.scrim}" stop-opacity="0" />`;

  const weatherLayer = renderWeatherOverlay({
    slot: "hero",
    timePeriod,
    weatherKind,
    theme,
    hasDedicatedPeriodArt,
    hasDedicatedWeatherArt,
    activityState,
  });

  const backgroundMarkup = backgroundDataUri
    ? `<g clip-path="url(#${clipId})">
    <image x="0" y="0" width="${HERO_WIDTH}" height="${HERO_HEIGHT}" preserveAspectRatio="xMidYMid slice" href="${escapeXml(backgroundDataUri)}" />
    ${weatherLayer.markup}
    <rect x="0" y="0" width="${HERO_WIDTH}" height="${HERO_HEIGHT}" fill="url(#${scrimId})" />
  </g>`
    : `<rect class="fallback-bg" x="0.5" y="0.5" width="${HERO_WIDTH - 1}" height="${HERO_HEIGHT - 1}" rx="${CARD_RADIUS}" />`;

  const statusText = String(profileStatus ?? "").trim();
  const statusMarkup = statusText
    ? `<tspan class="status-sep" dx="14">/</tspan><tspan class="status-text" dx="10">${escapeXml(statusText)}</tspan>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${HERO_WIDTH}" height="${HERO_HEIGHT}" viewBox="0 0 ${HERO_WIDTH} ${HERO_HEIGHT}" role="img" aria-labelledby="title description">
  <title id="title">${escapeXml(config.name)}</title>
  <desc id="description">${escapeXml([config.handle, ...config.lines, config.roleLine, statusText].filter(Boolean).join(" "))}</desc>
  <defs>
    <clipPath id="${clipId}">
      <rect x="0.5" y="0.5" width="${HERO_WIDTH - 1}" height="${HERO_HEIGHT - 1}" rx="${CARD_RADIUS}" />
    </clipPath>
    <linearGradient id="${scrimId}" x1="0%" y1="0%" x2="100%" y2="0%">
      ${scrimStops}
    </linearGradient>
    ${weatherLayer.defs}
  </defs>
  <style>
    .fallback-bg { fill: ${palette.cardBg}; }
    .frame-border { fill: none; stroke: ${palette.border}; stroke-width: 1; }
    .hero-name { fill: ${palette.title}; font: 700 30px ${FONT_SANS}; letter-spacing: -0.3px; }
    .hero-handle { fill: ${palette.warm}; font: 500 13px ${FONT_MONO}; }
    .rule { fill: ${palette.warm}; opacity: ${isDark ? "0.85" : "0.75"}; }
    .subtitle { fill: ${palette.body}; font: 400 14px ${FONT_SANS}; }
    .subtitle-muted { fill: ${palette.muted}; font: 400 14px ${FONT_SANS}; }
    .role { fill: ${palette.muted}; font: 400 12px ${FONT_SANS}; }
    .status-sep { fill: ${palette.border}; font: 400 12px ${FONT_MONO}; }
    .status-text { fill: ${palette.warm}; font: 500 12px ${FONT_SANS}; }
    ${weatherLayer.css}
  </style>

  ${backgroundMarkup}
  <rect class="frame-border" x="0.5" y="0.5" width="${HERO_WIDTH - 1}" height="${HERO_HEIGHT - 1}" rx="${CARD_RADIUS}" />

  <text x="36" y="64">
    <tspan class="hero-name">${escapeXml(config.name)}</tspan>
    <tspan class="hero-handle" dx="12">${escapeXml(config.handle)}</tspan>
  </text>
  <rect class="rule" x="36" y="80" width="28" height="2" rx="1" />
  <text class="subtitle" x="36" y="110">${escapeXml(config.lines[0])}</text>
  <text class="subtitle-muted" x="36" y="134">${escapeXml(config.lines[1])}</text>
  <text class="role" x="36" y="172">${escapeXml(config.roleLine)}${statusMarkup}</text>
</svg>
`;
}

/**
 * 组装书桌尾封底行的访客点灯/纸条展示文案（绝不虚构假计数）。
 */
function buildLampMetaLine({ lampCount = 0, latestNote = null } = {}) {
  const count = Math.max(0, Number(lampCount) || 0);
  if (latestNote?.author && latestNote?.message) {
    const suffix = count > 0 ? `（已有 ${count} 次点灯）` : "";
    return `最新纸条 @${latestNote.author}：${latestNote.message}${suffix}`;
  }
  if (count > 0) {
    return `已有 ${count} 位路过的人点亮过这盏灯`;
  }
  return "路过可以点亮这盏灯，或留一句纸条";
}

/**
 * 渲染底部书桌微光 Colophon 尾封（明暗独立双版），联动泰安实况天气、窗内动效与访客点灯。
 */
export function renderFooterBanner({
  theme = "dark",
  subline = FOOTER_CONFIG.fallbackSubline,
  weatherNote = null,
  solarTerm = null,
  timePeriod = "night",
  weatherKind = "clear",
  activityState = "steady",
  lampCount = 0,
  latestNote = null,
  config = FOOTER_CONFIG,
  backgroundDataUri = null,
  hasDedicatedPeriodArt = false,
  hasDedicatedWeatherArt = false,
} = {}) {
  const isDark = theme !== "light";
  const palette = isDark ? THEME_TOKENS.dark : THEME_TOKENS.light;
  const clipId = `footer-clip-${theme}`;
  const scrimId = `footer-scrim-${theme}`;
  const isDayScene = timePeriod === "dawn" || timePeriod === "day";
  const crossTone = (isDark && isDayScene) || (!isDark && !isDayScene);
  const scrimStops = crossTone
    ? `<stop offset="0%" stop-color="${palette.scrim}" stop-opacity="0.99" />
      <stop offset="38%" stop-color="${palette.scrim}" stop-opacity="0.96" />
      <stop offset="48%" stop-color="${palette.scrim}" stop-opacity="0.78" />
      <stop offset="56%" stop-color="${palette.scrim}" stop-opacity="0.40" />
      <stop offset="64%" stop-color="${palette.scrim}" stop-opacity="0.10" />
      <stop offset="70%" stop-color="${palette.scrim}" stop-opacity="0" />`
    : `<stop offset="0%" stop-color="${palette.scrim}" stop-opacity="${isDark ? "0.88" : "0.90"}" />
      <stop offset="42%" stop-color="${palette.scrim}" stop-opacity="${isDark ? "0.66" : "0.72"}" />
      <stop offset="54%" stop-color="${palette.scrim}" stop-opacity="${isDark ? "0.26" : "0.32"}" />
      <stop offset="64%" stop-color="${palette.scrim}" stop-opacity="0" />`;

  const weatherLayer = renderWeatherOverlay({
    slot: "footer",
    timePeriod,
    weatherKind,
    theme,
    hasDedicatedPeriodArt,
    hasDedicatedWeatherArt,
    activityState,
  });

  const backgroundMarkup = backgroundDataUri
    ? `<g clip-path="url(#${clipId})">
    <image x="0" y="0" width="${FOOTER_WIDTH}" height="${FOOTER_HEIGHT}" preserveAspectRatio="xMaxYMid slice" href="${escapeXml(backgroundDataUri)}" />
    ${weatherLayer.markup}
    <rect x="0" y="0" width="${FOOTER_WIDTH}" height="${FOOTER_HEIGHT}" fill="url(#${scrimId})" />
  </g>`
    : `<rect class="fallback-bg" x="0.5" y="0.5" width="${FOOTER_WIDTH - 1}" height="${FOOTER_HEIGHT - 1}" rx="${CARD_RADIUS}" />`;

  const cleanWeather = String(weatherNote ?? "").trim();
  const cleanTerm = String(solarTerm ?? "").trim();
  const weatherDisplay =
    cleanWeather && cleanTerm && !cleanWeather.includes(cleanTerm)
      ? `${cleanWeather} · ${cleanTerm}`
      : cleanWeather || (cleanTerm ? `泰安 · ${cleanTerm}` : "");
  const weatherMarkup = weatherDisplay
    ? `<text class="weather" x="68" y="38">${escapeXml(weatherDisplay)}</text>`
    : "";
  const lampLine = buildLampMetaLine({ lampCount, latestNote });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${FOOTER_WIDTH}" height="${FOOTER_HEIGHT}" viewBox="0 0 ${FOOTER_WIDTH} ${FOOTER_HEIGHT}" role="img" aria-labelledby="title description">
  <title id="title">${escapeXml(config.headline)}</title>
  <desc id="description">${escapeXml([config.headline, subline, weatherDisplay, lampLine].filter(Boolean).join(" "))}</desc>
  <defs>
    <clipPath id="${clipId}">
      <rect x="0.5" y="0.5" width="${FOOTER_WIDTH - 1}" height="${FOOTER_HEIGHT - 1}" rx="${CARD_RADIUS}" />
    </clipPath>
    <linearGradient id="${scrimId}" x1="0%" y1="0%" x2="100%" y2="0%">
      ${scrimStops}
    </linearGradient>
    ${weatherLayer.defs}
  </defs>
  <style>
    .fallback-bg { fill: ${palette.cardBg}; }
    .frame-border { fill: none; stroke: ${palette.border}; stroke-width: 1; }
    .headline { fill: ${palette.title}; font: 600 18px ${FONT_SANS}; letter-spacing: 0.2px; }
    .subline { fill: ${palette.body}; font: 400 12.5px ${FONT_SANS}; }
    .weather { fill: ${palette.muted}; font: 400 11px ${FONT_MONO}; }
    .lamp { fill: ${palette.warm}; font: 400 11.5px ${FONT_SANS}; }
    .rule { fill: ${palette.warm}; opacity: ${isDark ? "0.85" : "0.75"}; }
    ${weatherLayer.css}
  </style>

  ${backgroundMarkup}
  <rect class="frame-border" x="0.5" y="0.5" width="${FOOTER_WIDTH - 1}" height="${FOOTER_HEIGHT - 1}" rx="${CARD_RADIUS}" />

  <rect class="rule" x="36" y="34" width="22" height="2" rx="1" />
  ${weatherMarkup}
  <text class="headline" x="36" y="68">${escapeXml(config.headline)}</text>
  <text class="subline" x="36" y="94">${escapeXml(subline)}</text>
  <text class="lamp" x="36" y="122">${escapeXml(lampLine)}</text>
</svg>
`;
}

async function loadLiveState(assetsDir) {
  try {
    const raw = await fs.readFile(path.join(assetsDir, "live-state.json"), "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/**
 * 写入明暗双版 Hero Banner 与 Colophon 尾封 SVG（实况昼夜优先，支持 assets/scenes/ 自动扩展）。
 */
export async function writeHeroBanners({
  outputDirectory,
  assetsDirectory,
  profileStatus,
  footerSubline,
  weatherNote,
  solarTerm,
  timePeriod,
  weatherKind,
  windSpeed,
  windDirection,
  sunrise,
  sunset,
  activityState,
  lampCount,
  latestNote,
  persistLiveState = false,
} = {}) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const output = outputDirectory
    ? path.resolve(outputDirectory)
    : path.resolve(scriptDir, "../assets/generated");
  const assets = assetsDirectory
    ? path.resolve(assetsDirectory)
    : path.resolve(scriptDir, "../assets");
  await fs.mkdir(output, { recursive: true });

  const cached = await loadLiveState(assets);
  const resolvedProfileStatus =
    profileStatus !== undefined ? profileStatus : cached.profileStatus ?? null;
  const resolvedSubline =
    footerSubline !== undefined
      ? footerSubline
      : cached.footerSubline ?? FOOTER_CONFIG.fallbackSubline;
  const resolvedWeather =
    weatherNote !== undefined ? weatherNote : cached.weatherNote ?? null;
  const resolvedSolarTerm =
    solarTerm !== undefined ? solarTerm : cached.solarTerm ?? null;
  const resolvedPeriod =
    timePeriod !== undefined ? timePeriod : cached.timePeriod ?? resolveTimePeriod();
  const resolvedKind =
    weatherKind !== undefined ? weatherKind : cached.weatherKind ?? "clear";
  const resolvedWindSpeed =
    windSpeed !== undefined ? windSpeed : cached.windSpeed ?? null;
  const resolvedWindDirection =
    windDirection !== undefined ? windDirection : cached.windDirection ?? null;
  const resolvedSunrise =
    sunrise !== undefined ? sunrise : cached.sunrise ?? null;
  const resolvedSunset =
    sunset !== undefined ? sunset : cached.sunset ?? null;
  const resolvedActivityState =
    activityState !== undefined ? activityState : cached.activityState ?? "steady";

  if (persistLiveState) {
    await fs.writeFile(
      path.join(assets, "live-state.json"),
      `${JSON.stringify(
        {
          profileStatus: resolvedProfileStatus,
          footerSubline: resolvedSubline,
          weatherNote: resolvedWeather,
          solarTerm: resolvedSolarTerm,
          timePeriod: resolvedPeriod,
          weatherKind: resolvedKind,
          windSpeed: resolvedWindSpeed,
          windDirection: resolvedWindDirection,
          sunrise: resolvedSunrise,
          sunset: resolvedSunset,
          activityState: resolvedActivityState,
        },
        null,
        2
      )}\n`,
      "utf8"
    );
  }

  let resolvedLampCount = lampCount;
  let resolvedLatestNote = latestNote;
  if (resolvedLampCount === undefined || resolvedLatestNote === undefined) {
    try {
      const gbRaw = await fs.readFile(path.join(assets, "guestbook.json"), "utf8");
      const gb = JSON.parse(gbRaw);
      if (resolvedLampCount === undefined) resolvedLampCount = gb?.lampCount ?? 0;
      if (resolvedLatestNote === undefined) resolvedLatestNote = gb?.notes?.[0] ?? null;
    } catch {
      resolvedLampCount ??= 0;
      resolvedLatestNote ??= null;
    }
  }

  const [heroDarkAsset, heroLightAsset, footerDarkAsset, footerLightAsset] = await Promise.all([
    resolveSceneAsset(assets, "hero", {
      timePeriod: resolvedPeriod,
      weatherKind: resolvedKind,
      theme: "dark",
    }),
    resolveSceneAsset(assets, "hero", {
      timePeriod: resolvedPeriod,
      weatherKind: resolvedKind,
      theme: "light",
    }),
    resolveSceneAsset(assets, "footer", {
      timePeriod: resolvedPeriod,
      weatherKind: resolvedKind,
      theme: "dark",
    }),
    resolveSceneAsset(assets, "footer", {
      timePeriod: resolvedPeriod,
      weatherKind: resolvedKind,
      theme: "light",
    }),
  ]);

  const files = [
    [
      path.join(output, "hero-banner-dark.svg"),
      renderHeroBanner({
        theme: "dark",
        profileStatus: resolvedProfileStatus,
        timePeriod: resolvedPeriod,
        weatherKind: resolvedKind,
        activityState: resolvedActivityState,
        backgroundDataUri: heroDarkAsset.dataUri,
        hasDedicatedPeriodArt: heroDarkAsset.hasDedicatedPeriodArt,
        hasDedicatedWeatherArt: heroDarkAsset.hasDedicatedWeatherArt,
      }),
    ],
    [
      path.join(output, "hero-banner-light.svg"),
      renderHeroBanner({
        theme: "light",
        profileStatus: resolvedProfileStatus,
        timePeriod: resolvedPeriod,
        weatherKind: resolvedKind,
        activityState: resolvedActivityState,
        backgroundDataUri: heroLightAsset.dataUri,
        hasDedicatedPeriodArt: heroLightAsset.hasDedicatedPeriodArt,
        hasDedicatedWeatherArt: heroLightAsset.hasDedicatedWeatherArt,
      }),
    ],
    [
      path.join(output, "footer-banner-dark.svg"),
      renderFooterBanner({
        theme: "dark",
        subline: resolvedSubline,
        weatherNote: resolvedWeather,
        solarTerm: resolvedSolarTerm,
        timePeriod: resolvedPeriod,
        weatherKind: resolvedKind,
        activityState: resolvedActivityState,
        lampCount: resolvedLampCount,
        latestNote: resolvedLatestNote,
        backgroundDataUri: footerDarkAsset.dataUri,
        hasDedicatedPeriodArt: footerDarkAsset.hasDedicatedPeriodArt,
        hasDedicatedWeatherArt: footerDarkAsset.hasDedicatedWeatherArt,
      }),
    ],
    [
      path.join(output, "footer-banner-light.svg"),
      renderFooterBanner({
        theme: "light",
        subline: resolvedSubline,
        weatherNote: resolvedWeather,
        solarTerm: resolvedSolarTerm,
        timePeriod: resolvedPeriod,
        weatherKind: resolvedKind,
        activityState: resolvedActivityState,
        lampCount: resolvedLampCount,
        latestNote: resolvedLatestNote,
        backgroundDataUri: footerLightAsset.dataUri,
        hasDedicatedPeriodArt: footerLightAsset.hasDedicatedPeriodArt,
        hasDedicatedWeatherArt: footerLightAsset.hasDedicatedWeatherArt,
      }),
    ],
  ];

  await Promise.all(files.map(([filePath, content]) => fs.writeFile(filePath, content, "utf8")));
  return files.map(([filePath]) => filePath);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
const modulePath = fileURLToPath(import.meta.url);
if (invokedPath && invokedPath.toLowerCase() === modulePath.toLowerCase()) {
  await writeHeroBanners();
}
