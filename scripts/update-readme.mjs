import fs from "node:fs/promises";

import { computeSolarTerm, resolveSunTimes } from "./almanac.mjs";
import { collectAllReposActivity } from "./commit-collector.mjs";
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

async function main() {
  const [activity, weather, profileStatus, releasePairs] = await Promise.all([
    collectAllReposActivity({
      username: USERNAME,
      token,
      headers,
      excludedRepos: EXCLUDED_REPOS,
    }),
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
  const { allCommits, repoStats, totalReposScanned, totalBranchesScanned, source } =
    activity;
  console.log(
    `Collected ${allCommits.length} unique commits across ${totalReposScanned} repos / ${totalBranchesScanned} branches via ${source}.`
  );

  // 24 小时昼夜星轨与深夜占比聚焦最近 200 条真实提交，避免多年前的冷门仓库稀释近期节律
  const rhythmCommits = allCommits.slice(0, 200);

  const activeRepos = [...repoStats].sort((a, b) => {
    const scoreA = a.stars * 20 + a.count;
    const scoreB = b.stars * 20 + b.count;
    return scoreB - scoreA;
  });

  const now = new Date();
  const updatedAt = now.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const nightSummary = summarizeNightShift(rhythmCommits, now);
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
    writeNightRhythmSvgs(rhythmCommits, undefined, {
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
