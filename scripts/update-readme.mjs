import fs from "node:fs/promises";

import { computeSolarTerm, resolveSunTimes } from "./almanac.mjs";
import {
  FEATURED_PROJECTS,
  writeFeaturedProjectCards,
} from "./featured-project-cards.mjs";
import {
  loadGuestbook,
  syncGuestbookDrawerInReadme,
  writeGuestConstellationSvgs,
} from "./guestbook.mjs";
import { writeHeroBanners } from "./hero-banner.mjs";
import {
  fetchLatestReleaseTag,
  fetchProfileStatus,
  fetchTaianWeather,
  formatWeatherNote,
} from "./live-context.mjs";
import { writeNightRhythmSvgs } from "./night-rhythm.mjs";
import {
  formatNightSubline,
  renderActivityCardsEmbed,
  renderProjectPulseCard,
  renderRecentCommitsCard,
  summarizeNightShift,
} from "./readme-cards.mjs";
import { classifyWeatherKind, resolveTimePeriod } from "./scene-engine.mjs";

const USERNAME = "HF-CYGG";
const README_PATH = "README.md";
const GENERATED_DIR = "assets/generated";
const RECENT_COMMITS_CARD_PATH = `${GENERATED_DIR}/recent-project-commits.svg`;
const PROJECT_PULSE_CARD_PATH = `${GENERATED_DIR}/project-pulse.svg`;

const TRACKED_REPOS = [
  "HF-CYGG/Dawn-Course",
  "HF-CYGG/Y-Link",
  "HF-CYGG/LumaSR",
  "HF-CYGG/EquipTrack",
  "HF-CYGG/CtxSift",
  "HF-CYGG/qq-emote-deck",
  "HF-CYGG/InfraCount",
];

const EXCLUDED_REPOS = new Set([`${USERNAME}/${USERNAME}`]);

const token = process.env.GITHUB_TOKEN;
const headers = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "HF-CYGG-profile-readme",
};

if (token) {
  headers.Authorization = `Bearer ${token}`;
}

async function githubFetch(url) {
  const res = await fetch(url, { headers });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub API failed: ${res.status} ${url}\n${text}`);
  }

  return res;
}

async function githubGet(url) {
  const res = await githubFetch(url);
  return res.json();
}

function shortMessage(message) {
  return message.split("\n")[0].trim();
}

/**
 * 利用 per_page=1 的 Link 响应头精确读取仓库默认分支的真实总提交数。
 */
async function getTotalCommitCount(repoFullName) {
  const res = await githubFetch(
    `https://api.github.com/repos/${repoFullName}/commits?per_page=1`
  );
  const linkHeader = res.headers.get("link") ?? "";
  const lastMatch = linkHeader.match(/[?&]page=(\d+)>;\s*rel="last"/);
  if (lastMatch) {
    return Number(lastMatch[1]);
  }
  const items = await res.json();
  return Array.isArray(items) ? items.length : 0;
}

async function getTrackedRepos() {
  const repos = await githubGet(
    `https://api.github.com/users/${USERNAME}/repos?per_page=100&sort=pushed`
  );

  const repoByFullName = new Map(
    repos
      .filter((repo) => !repo.fork && !repo.archived && !EXCLUDED_REPOS.has(repo.full_name))
      .map((repo) => [repo.full_name, repo])
  );

  return TRACKED_REPOS
    .map((fullName) => repoByFullName.get(fullName))
    .filter(Boolean);
}

async function getRecentCommits(repoFullName) {
  // 每个仓库取最近 30 条提交，让 24 小时作息丝带样本更平滑，且不增加请求次数
  const commits = await githubGet(
    `https://api.github.com/repos/${repoFullName}/commits?author=${USERNAME}&per_page=30`
  );

  return commits.map((item) => ({
    repo: repoFullName,
    sha: item.sha,
    message: shortMessage(item.commit.message),
    date: item.commit.committer.date,
  }));
}

async function main() {
  const [repos, weather, profileStatus, releasePairs] = await Promise.all([
    getTrackedRepos(),
    fetchTaianWeather(),
    fetchProfileStatus(USERNAME, token),
    Promise.all(
      FEATURED_PROJECTS.map(async (project) => [
        project.slug,
        await fetchLatestReleaseTag(project.repo, headers),
      ])
    ),
  ]);

  const releases = Object.fromEntries(releasePairs.filter(([, tag]) => Boolean(tag)));

  const allCommits = [];
  const repoStats = [];

  for (const repo of repos) {
    try {
      const [commits, totalCommits] = await Promise.all([
        getRecentCommits(repo.full_name),
        getTotalCommitCount(repo.full_name).catch(() => null),
      ]);
      repoStats.push({
        name: repo.full_name,
        count: totalCommits ?? commits.length,
        stars: repo.stargazers_count ?? 0,
        language: repo.language ?? null,
        pushedAt: repo.pushed_at,
      });
      allCommits.push(...commits);
    } catch (error) {
      console.warn(`Skip ${repo.full_name}: ${error.message}`);
    }
  }

  allCommits.sort((a, b) => new Date(b.date) - new Date(a.date));

  const activeRepos = repoStats.sort((a, b) => {
    const scoreA = a.stars * 20 + a.count;
    const scoreB = b.stars * 20 + b.count;
    return scoreB - scoreA;
  });

  const now = new Date();
  const updatedAt = now.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const nightSummary = summarizeNightShift(allCommits, now);
  const footerSubline = formatNightSubline(nightSummary);
  const activityState = nightSummary?.activityState ?? "resting";
  const weatherNote = formatWeatherNote(weather, now);
  const solarTerm = computeSolarTerm(now);
  const sunTimes = resolveSunTimes({
    now,
    sunrise: weather?.sunrise ?? null,
    sunset: weather?.sunset ?? null,
  });
  const timePeriod = resolveTimePeriod(now, sunTimes);
  const weatherKind = weather ? classifyWeatherKind(weather.code) : "clear";
  const windSpeed = weather?.windSpeed ?? null;
  const windDirection = weather?.windDirection ?? null;
  const guestbook = await loadGuestbook();

  await fs.mkdir(GENERATED_DIR, { recursive: true });
  await Promise.all([
    fs.writeFile(
      RECENT_COMMITS_CARD_PATH,
      renderRecentCommitsCard(allCommits, { updatedAt })
    ),
    fs.writeFile(
      PROJECT_PULSE_CARD_PATH,
      renderProjectPulseCard(activeRepos, { updatedAt })
    ),
    writeNightRhythmSvgs(allCommits, undefined, {
      now,
      timePeriod,
      weatherKind,
      weatherNote,
      sunrise: sunTimes.sunrise,
      sunset: sunTimes.sunset,
    }),
    writeFeaturedProjectCards({ releases }),
    writeHeroBanners({
      profileStatus,
      footerSubline,
      weatherNote,
      solarTerm: solarTerm.name,
      timePeriod,
      weatherKind,
      windSpeed,
      windDirection,
      sunrise: sunTimes.sunrise,
      sunset: sunTimes.sunset,
      activityState,
      lampCount: guestbook.lampCount,
      latestNote: guestbook.notes[0] ?? null,
      persistLiveState: true,
    }),
    writeGuestConstellationSvgs(guestbook, undefined, {
      weatherKind,
      timePeriod,
      solarTerm: solarTerm.name,
      windSpeed,
      windDirection,
      activityState,
    }),
  ]);

  const generated = renderActivityCardsEmbed({
    recentCardPath: RECENT_COMMITS_CARD_PATH,
    pulseCardPath: PROJECT_PULSE_CARD_PATH,
  });

  const readme = await fs.readFile(README_PATH, "utf8");
  const markerPattern =
    /<!-- RECENT_ACTIVITY:START -->[\s\S]*?<!-- RECENT_ACTIVITY:END -->/;

  if (!markerPattern.test(readme)) {
    throw new Error("README markers not found.");
  }

  const nextReadme = readme.replace(
    markerPattern,
    `<!-- RECENT_ACTIVITY:START -->\n${generated}\n<!-- RECENT_ACTIVITY:END -->`
  );

  if (nextReadme !== readme) {
    await fs.writeFile(README_PATH, nextReadme);
  }
  await syncGuestbookDrawerInReadme(guestbook, README_PATH);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
