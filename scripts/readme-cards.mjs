import {
  CARD_RADIUS,
  FONT_MONO,
  FONT_SANS,
  THEME_TOKENS,
  escapeXml,
} from "./theme-tokens.mjs";

const CARD_WIDTH = 560;
const CARD_HEIGHT = 248;
const ROW_LIMIT = 6;
const BAR_WIDTH = 152;

const LANGUAGE_COLORS = {
  Kotlin: "#A97BFF",
  TypeScript: "#3178C6",
  JavaScript: "#F1E05A",
  Vue: "#41B883",
  Python: "#3572A5",
  Swift: "#F05138",
};

const NOISE_COMMIT_PATTERN =
  /^(?:merge\s+(?:pull request|branch|remote-tracking branch)|add files via upload|update readme(?:\.md)?|initial commit\b)/i;

/**
 * 按显示宽度（中文/全角记 2，ASCII 记 1）截断，避免中英文混排时右侧出现大块空白或溢出。
 */
function truncateByWidth(value, maxUnits) {
  let width = 0;
  let result = "";
  const chars = Array.from(String(value ?? ""));

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const unit = /[^\u0000-\u00ff]/.test(ch) ? 2 : 1;
    if (width + unit > maxUnits) {
      return `${result.trimEnd()}…`;
    }
    result += ch;
    width += unit;
  }

  return result;
}

function formatDate(dateString) {
  const date = new Date(dateString);
  return Number.isNaN(date.getTime()) ? "-" : date.toISOString().slice(0, 10);
}

function formatCompactDate(dateString) {
  const full = formatDate(dateString);
  return full === "-" ? "-" : full.slice(2);
}

function repoShortName(fullName) {
  return String(fullName ?? "").replace(/^HF-CYGG\//, "");
}

/**
 * 过滤无信息量的 Merge/直接上传提交，并采用跨仓库轮询策略防止单一项目刷屏。
 */
export function selectDiverseCommits(
  commits = [],
  { limit = ROW_LIMIT, maxPerRepo = 2 } = {}
) {
  if (!Array.isArray(commits) || commits.length === 0) {
    return [];
  }

  const sorted = [...commits].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );

  // 先优先剔除 Merge 等噪音提交，若剔除后为空则回退保留
  const meaningful = sorted.filter(
    (item) => !NOISE_COMMIT_PATTERN.test(String(item.message ?? "").trim())
  );
  const pool = meaningful.length > 0 ? meaningful : sorted;

  // 按仓库分组（每组内部保持最新在前）
  const byRepo = new Map();
  for (const commit of pool) {
    const key = commit.repo ?? "unknown";
    if (!byRepo.has(key)) {
      byRepo.set(key, []);
    }
    byRepo.get(key).push(commit);
  }

  // 第一轮：按最近活跃顺序每个仓库先取 1 条，保证多项目多样性
  const picked = [];
  const counts = new Map();
  for (const [repo, list] of byRepo.entries()) {
    if (picked.length >= limit) break;
    picked.push(list[0]);
    counts.set(repo, 1);
  }

  // 第二轮：若未满 limit，再按时间顺序补足（单仓库不超过 maxPerRepo）
  if (picked.length < limit) {
    const pickedSet = new Set(picked);
    for (const commit of pool) {
      if (picked.length >= limit) break;
      if (pickedSet.has(commit)) continue;
      const repo = commit.repo ?? "unknown";
      const used = counts.get(repo) ?? 0;
      if (used >= maxPerRepo) continue;
      picked.push(commit);
      pickedSet.add(commit);
      counts.set(repo, used + 1);
    }
  }

  // 兜底：若仓库数极少仍未填满，放开单仓库限制补齐
  if (picked.length < limit) {
    const pickedSet = new Set(picked);
    for (const commit of pool) {
      if (picked.length >= limit) break;
      if (pickedSet.has(commit)) continue;
      picked.push(commit);
      pickedSet.add(commit);
    }
  }

  return picked.sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );
}

/**
 * 复用统一 Editorial Night Studio 色板，双主题自适应。
 */
function cardStyle() {
  const light = THEME_TOKENS.light;
  const dark = THEME_TOKENS.dark;

  return `<style>
    .card { fill: ${light.cardBg}; stroke: ${light.border}; }
    .divider { fill: ${light.divider}; }
    .title, .project { fill: ${light.title}; }
    .body { fill: ${light.body}; }
    .muted, .meta { fill: ${light.muted}; }
    .accent { fill: ${light.accent}; }
    .warm { fill: ${light.warm}; }
    .badge { fill: ${light.pillBg}; }
    .badge-text { fill: ${light.accent}; }
    .badge-warm { fill: ${light.warmSoft}; }
    .badge-warm-text { fill: ${light.warm}; }
    .track { fill: ${light.track}; }
    .bar { fill: ${light.bar}; }
    .bar-warm { fill: ${light.barWarm}; }
    .title { font: 600 14.5px ${FONT_SANS}; }
    .project { font: 600 12px ${FONT_SANS}; }
    .body { font: 400 12px ${FONT_SANS}; }
    .muted { font: 400 11px ${FONT_SANS}; }
    .badge-text, .badge-warm-text { font: 600 10.5px ${FONT_MONO}; }
    .meta { font: 400 10.5px ${FONT_MONO}; }
    .stars { font: 600 10.5px ${FONT_MONO}; }
    @media (prefers-color-scheme: dark) {
      .card { fill: ${dark.cardBg}; stroke: ${dark.border}; }
      .divider { fill: ${dark.divider}; }
      .title, .project { fill: ${dark.title}; }
      .body { fill: ${dark.body}; }
      .muted, .meta { fill: ${dark.muted}; }
      .accent { fill: ${dark.accent}; }
      .warm { fill: ${dark.warm}; }
      .badge { fill: ${dark.pillBg}; }
      .badge-text { fill: ${dark.accent}; }
      .badge-warm { fill: ${dark.warmSoft}; }
      .badge-warm-text { fill: ${dark.warm}; }
      .track { fill: ${dark.track}; }
      .bar { fill: ${dark.bar}; }
      .bar-warm { fill: ${dark.barWarm}; }
    }
    #gh-dark-mode-only:target .card { fill: ${dark.cardBg}; stroke: ${dark.border}; }
    #gh-dark-mode-only:target .divider { fill: ${dark.divider}; }
    #gh-dark-mode-only:target .title,
    #gh-dark-mode-only:target .project { fill: ${dark.title}; }
    #gh-dark-mode-only:target .body { fill: ${dark.body}; }
    #gh-dark-mode-only:target .muted,
    #gh-dark-mode-only:target .meta { fill: ${dark.muted}; }
    #gh-dark-mode-only:target .accent { fill: ${dark.accent}; }
    #gh-dark-mode-only:target .warm { fill: ${dark.warm}; }
    #gh-dark-mode-only:target .badge { fill: ${dark.pillBg}; }
    #gh-dark-mode-only:target .badge-text { fill: ${dark.accent}; }
    #gh-dark-mode-only:target .badge-warm { fill: ${dark.warmSoft}; }
    #gh-dark-mode-only:target .badge-warm-text { fill: ${dark.warm}; }
    #gh-dark-mode-only:target .track { fill: ${dark.track}; }
    #gh-dark-mode-only:target .bar { fill: ${dark.bar}; }
    #gh-dark-mode-only:target .bar-warm { fill: ${dark.barWarm}; }
  </style>`;
}

function renderCard({ title, description, headerMeta, rows, footer }) {
  return `<svg id="gh-dark-mode-only" xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}" role="img" aria-labelledby="title description">
  <title id="title">${escapeXml(title)}</title>
  <desc id="description">${escapeXml(description)}</desc>
  ${cardStyle()}
  <rect class="card" x="0.5" y="0.5" width="${CARD_WIDTH - 1}" height="${CARD_HEIGHT - 1}" rx="${CARD_RADIUS}" />
  <text class="title" x="20" y="29">${escapeXml(title)}</text>
  <text class="meta" x="540" y="29" text-anchor="end">${escapeXml(headerMeta)}</text>
  <rect class="divider" x="20" y="42" width="520" height="1" />
  ${rows.join("\n  ")}
  <text class="meta" x="20" y="233">${escapeXml(footer)}</text>
</svg>
`;
}

/**
 * 渲染多项目均衡的近期提交卡片：左侧等宽仓库胶囊，中段宽幅中文提交描述，右侧紧凑日期。
 */
export function renderRecentCommitsCard(commits, { updatedAt }) {
  const visibleCommits = selectDiverseCommits(commits, { limit: ROW_LIMIT });
  const rows = visibleCommits.map((commit, index) => {
    const y = 66 + index * 27;
    const repo = escapeXml(truncateByWidth(repoShortName(commit.repo), 13));
    const message = escapeXml(truncateByWidth(commit.message, 46));
    const date = escapeXml(formatCompactDate(commit.date));
    const isLatest = index === 0;
    const badgeClass = isLatest ? "badge-warm" : "badge";
    const textClass = isLatest ? "badge-warm-text" : "badge-text";

    return `<rect class="${badgeClass}" x="20" y="${y - 13.5}" width="102" height="19" rx="5" />
  <text class="${textClass}" x="71" y="${y - 0.5}" text-anchor="middle">${repo}</text>
  <text class="body" x="134" y="${y}">${message}</text>
  <text class="meta" x="540" y="${y}" text-anchor="end">${date}</text>`;
  });

  if (rows.length === 0) {
    rows.push(
      `<text class="muted" x="20" y="74">No recent project commits found.</text>`
    );
  }

  return renderCard({
    title: "近期提交",
    description: "Across all public repositories and branches, filtered for meaningful commits.",
    headerMeta: `跨项目精选 · ${visibleCommits.length} 条`,
    rows,
    footer: `Synced ${updatedAt}`,
  });
}

/**
 * 渲染带语言色点、真实累计提交比例条与 Star 数的项目脉搏卡片。
 */
export function renderProjectPulseCard(repos, { updatedAt }) {
  const visibleRepos = repos.slice(0, ROW_LIMIT);
  const maxCount = Math.max(...visibleRepos.map((repo) => Number(repo.count) || 0), 1);
  // 使用平方根平滑大跨度提交量差异，让中小项目进度条也清晰可见且保有真实梯度
  const maxScale = Math.sqrt(maxCount);

  const rows = visibleRepos.map((repo, index) => {
    const y = 66 + index * 27;
    const name = escapeXml(truncateByWidth(repoShortName(repo.name), 15));
    const count = Math.max(0, Number(repo.count) || 0);
    const stars = Math.max(0, Number(repo.stars) || 0);
    const barWidth =
      count === 0
        ? 0
        : Math.max(10, Math.round((Math.sqrt(count) / maxScale) * BAR_WIDTH));
    const date = escapeXml(formatCompactDate(repo.pushedAt));
    const barClass = index === 0 ? "bar-warm" : "bar";
    const langColor = LANGUAGE_COLORS[repo.language] ?? null;
    const dotMarkup = langColor
      ? `<circle cx="24" cy="${y - 4}" r="3.2" fill="${langColor}" />`
      : `<circle class="accent" cx="24" cy="${y - 4}" r="3.2" />`;
    const starText = stars > 0 ? `★ ${stars}` : "";

    return `${dotMarkup}
  <text class="project" x="35" y="${y}">${name}</text>
  <rect class="track" x="154" y="${y - 7}" width="${BAR_WIDTH}" height="4.5" rx="2.25" />
  <rect class="${barClass}" x="154" y="${y - 7}" width="${barWidth}" height="4.5" rx="2.25" />
  <text class="meta" x="390" y="${y}" text-anchor="end">${count} commits</text>
  <text class="stars warm" x="456" y="${y}" text-anchor="end">${starText}</text>
  <text class="meta" x="540" y="${y}" text-anchor="end">${date}</text>`;
  });

  if (rows.length === 0) {
    rows.push(
      `<text class="muted" x="20" y="74">No tracked project activity yet.</text>`
    );
  }

  return renderCard({
    title: "项目脉搏",
    description: "Total commits, stars, primary languages, and latest commit dates across all public repositories.",
    headerMeta: "累计提交与 Stars",
    rows,
    footer: `Synced ${updatedAt}`,
  });
}

function renderPictureCard(cardPath, alt) {
  const source = escapeXml(`./${cardPath}`);
  const description = escapeXml(alt);

  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${source}#gh-dark-mode-only" /><source media="(prefers-color-scheme: light), (prefers-color-scheme: no-preference)" srcset="${source}#gh-light-mode-only" /><img width="49%" src="${source}#gh-light-mode-only" alt="${description}" /></picture>`;
}

export const ACTIVITY_PULSE_STATES = ["warm", "steady", "quiet", "resting"];

/**
 * 根据最近一次公开提交距当前时刻的小时数，推导书桌与夜喵的真实活跃脉搏档位：
 * - warm（<= 6h）：刚写完，茶还热着
 * - steady（6–72h）：常在桌边
 * - quiet（3–14 天）：这几天没怎么动键盘
 * - resting（> 14 天或无样本）：窗边打盹，茶杯保留一丝极淡余温
 */
export function resolveActivityPulse(commits = [], now = new Date()) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = Number.isNaN(nowDate.getTime()) ? Date.now() : nowDate.getTime();

  let latestMs = -Infinity;
  let commitsLast24h = 0;

  for (const commit of commits) {
    const t = new Date(commit?.date).getTime();
    if (Number.isNaN(t)) continue;
    if (t > latestMs) latestMs = t;
    if (nowMs - t >= 0 && nowMs - t <= 24 * 3600 * 1000) {
      commitsLast24h += 1;
    }
  }

  if (!Number.isFinite(latestMs)) {
    return { state: "resting", hoursSinceLastCommit: null, commitsLast24h: 0 };
  }

  const hoursSinceLastCommit = Math.max(0, (nowMs - latestMs) / 3600000);
  let state = "resting";
  if (hoursSinceLastCommit <= 6) {
    state = "warm";
  } else if (hoursSinceLastCommit <= 72) {
    state = "steady";
  } else if (hoursSinceLastCommit <= 14 * 24) {
    state = "quiet";
  }

  return {
    state,
    hoursSinceLastCommit: Number(hoursSinceLastCommit.toFixed(1)),
    commitsLast24h,
  };
}

/**
 * 统计北京时间（UTC+8）22:00–05:00 深夜提交，并可选按当前时刻推导提交脉搏档位。
 */
export function summarizeNightShift(commits = [], now = null) {
  if (!Array.isArray(commits) || commits.length === 0) {
    return null;
  }

  let nightCount = 0;
  let validCount = 0;
  let latest = null;
  let latestMs = -Infinity;

  for (const commit of commits) {
    const date = new Date(commit?.date);
    if (Number.isNaN(date.getTime())) {
      continue;
    }
    validCount += 1;
    if (date.getTime() > latestMs) {
      latestMs = date.getTime();
      latest = commit;
    }
    const cstHour = (date.getUTCHours() + 8) % 24;
    if (cstHour >= 22 || cstHour < 5) {
      nightCount += 1;
    }
  }

  if (validCount === 0) {
    return null;
  }

  const pulse = now ? resolveActivityPulse(commits, now) : null;
  return {
    latestRepo: repoShortName(latest?.repo),
    latestDate: formatDate(latest?.date),
    nightCount,
    totalCount: validCount,
    nightRatio: Math.round((nightCount / validCount) * 100),
    activityState: pulse ? pulse.state : undefined,
    hoursSinceLastCommit: pulse ? pulse.hoursSinceLastCommit : undefined,
  };
}

/**
 * 生成自然中文副行文案，按提交脉搏档位柔和变化并排印在底部书桌尾封 SVG 内。
 */
export function formatNightSubline(summary) {
  if (!summary || !summary.latestRepo) {
    return "平时写点代码，拍点照片，飞飞无人机。";
  }

  const state = summary.activityState;
  if (state === "warm") {
    return `刚刚动过 ${summary.latestRepo}，杯里的茶还是热的。`;
  }
  if (state === "quiet") {
    return `最近更新于 ${summary.latestRepo}（${summary.latestDate}），这几天没怎么动键盘。`;
  }
  if (state === "resting") {
    return `上次落笔在 ${summary.latestRepo}（${summary.latestDate}），夜喵正在窗边打盹。`;
  }

  return `最近更新于 ${summary.latestRepo}（${summary.latestDate}），近期约 ${summary.nightRatio}% 的提交在深夜。`;
}

export function renderActivityCardsEmbed({
  recentCardPath,
  pulseCardPath,
}) {
  const recentAlt = "HF-CYGG 最近项目提交动态卡片";
  const pulseAlt = "HF-CYGG 项目活跃度动态卡片";

  return `<div>
  ${renderPictureCard(recentCardPath, recentAlt)}
  ${renderPictureCard(pulseCardPath, pulseAlt)}
</div>`;
}
