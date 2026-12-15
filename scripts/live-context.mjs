/**
 * 实况上下文拉取模块：
 * 1. 泰安（UTC+8）实时时间与 Open-Meteo 公开天气（免 Key，异常静默降级）
 * 2. GitHub Profile Status（经 GraphQL 读取，无 Token 时静默降级）
 * 3. 旗舰仓库最新正式 Release Tag
 */

const TAIAN_WEATHER_URL =
  "https://api.open-meteo.com/v1/forecast?latitude=36.19&longitude=117.12&current=temperature_2m,weather_code,is_day,wind_speed_10m,wind_direction_10m&daily=sunrise,sunset&forecast_days=1&timezone=Asia%2FShanghai";

/**
 * 从 Open-Meteo 本地时间字符串（如 "2026-12-15T07:14"）提取 "HH:MM"。
 */
export function extractLocalClock(isoLike) {
  const matched = String(isoLike ?? "").trim().match(/(?:T|\s|^)(\d{2}:\d{2})/);
  return matched ? matched[1] : null;
}

const WIND_COMPASS = ["北风", "东北风", "东风", "东南风", "南风", "西南风", "西风", "西北风"];

/**
 * 将气象风向角（0°=正北、90°=正东）映射为中文八方位风向词。
 */
export function describeWindDirection(deg) {
  if (deg === null || deg === undefined || deg === "") return "微风";
  const numeric = Number(deg);
  if (!Number.isFinite(numeric)) return "微风";
  const norm = ((numeric % 360) + 360) % 360;
  return WIND_COMPASS[Math.round(norm / 45) % 8];
}

const WMO_LABELS = new Map([
  [0, "晴"],
  [1, "大部晴朗"],
  [2, "多云"],
  [3, "阴"],
  [45, "雾"],
  [48, "冻雾"],
  [51, "毛毛雨"],
  [53, "小雨"],
  [55, "中雨"],
  [61, "小雨"],
  [63, "中雨"],
  [65, "大雨"],
  [71, "小雪"],
  [73, "中雪"],
  [75, "大雪"],
  [80, "阵雨"],
  [81, "阵雨"],
  [82, "强阵雨"],
  [95, "雷阵雨"],
]);

/**
 * 将 WMO 天气代码映射为克制自然的中文天气词。
 */
export function describeWeatherCode(code) {
  const numeric = Number(code);
  if (WMO_LABELS.has(numeric)) {
    return WMO_LABELS.get(numeric);
  }
  if (numeric >= 51 && numeric <= 67) return "雨";
  if (numeric >= 71 && numeric <= 77) return "雪";
  if (numeric >= 80 && numeric <= 86) return "阵雨";
  if (numeric >= 95) return "雷雨";
  return "多云";
}

/**
 * 将 Date 格式化为北京时间（UTC+8）HH:MM。
 */
export function formatCstTime(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  const shifted = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const mm = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * 组装泰安实况微注（例如：泰安 06:20 · 晴 3°C）。
 */
export function formatWeatherNote(weather, now = new Date()) {
  const time = formatCstTime(now);
  if (!weather || typeof weather.temperature !== "number") {
    return time ? `泰安 ${time}` : null;
  }
  const temp = Math.round(weather.temperature);
  const label = weather.label || describeWeatherCode(weather.code);
  return time ? `泰安 ${time} · ${label} ${temp}°C` : `泰安 · ${label} ${temp}°C`;
}

/**
 * 拉取山东泰安实时天气，失败时返回 null 不阻断主流程。
 */
export async function fetchTaianWeather(fetchImpl = fetch) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetchImpl(TAIAN_WEATHER_URL, {
      signal: controller.signal,
      headers: { "User-Agent": "HF-CYGG-profile-readme" },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const body = await res.json();
    const current = body?.current;
    if (!current || typeof current.temperature_2m !== "number") {
      return null;
    }
    const daily = body?.daily;
    const sunrise = extractLocalClock(
      Array.isArray(daily?.sunrise) ? daily.sunrise[0] : daily?.sunrise
    );
    const sunset = extractLocalClock(
      Array.isArray(daily?.sunset) ? daily.sunset[0] : daily?.sunset
    );
    return {
      temperature: current.temperature_2m,
      code: current.weather_code,
      label: describeWeatherCode(current.weather_code),
      isDay: current.is_day === 1,
      windSpeed:
        typeof current.wind_speed_10m === "number" ? current.wind_speed_10m : null,
      windDirection:
        typeof current.wind_direction_10m === "number"
          ? current.wind_direction_10m
          : null,
      sunrise,
      sunset,
    };
  } catch {
    return null;
  }
}

/**
 * 拉取 GitHub Profile Status（需 GITHUB_TOKEN，无 Token 或未设置状态返回 null）。
 */
export async function fetchProfileStatus(username, token, fetchImpl = fetch) {
  if (!token) return null;
  try {
    const res = await fetchImpl("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "HF-CYGG-profile-readme",
      },
      body: JSON.stringify({
        query: `query($login: String!) {
          user(login: $login) {
            status { message }
          }
        }`,
        variables: { login: username },
      }),
    });
    if (!res.ok) return null;
    const body = await res.json();
    const message = String(body?.data?.user?.status?.message ?? "").trim();
    return message ? message.slice(0, 32) : null;
  } catch {
    return null;
  }
}

/**
 * 从 Release 元数据提取规范版本号：优先取语义化 tag_name；
 * 若仓库使用固定 `release` 标签（如 LumaSR），则回退从 Release 标题提取 `vX.Y.Z`。
 */
export function resolveReleaseVersion(release) {
  const tag = String(release?.tag_name ?? "").trim();
  const title = String(release?.name ?? "").trim();
  if (/^v?\d+\.\d+/.test(tag)) {
    return tag;
  }
  const match = title.match(/\bv\d+\.\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?\b/i);
  if (match) {
    return match[0];
  }
  return tag || null;
}

/**
 * 拉取指定仓库最新正式 Release 版本号（如 v1.0.6.1 / v0.3.3），无 Release 时返回 null。
 */
export async function fetchLatestReleaseTag(repoFullName, headers, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(
      `https://api.github.com/repos/${repoFullName}/releases/latest`,
      { headers }
    );
    if (!res.ok) return null;
    const body = await res.json();
    return resolveReleaseVersion(body);
  } catch {
    return null;
  }
}
