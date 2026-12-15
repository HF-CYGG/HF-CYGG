import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";

import {
  formatNightSubline,
  renderActivityCardsEmbed,
  renderProjectPulseCard,
  renderRecentCommitsCard,
  resolveActivityPulse,
  selectDiverseCommits,
  summarizeNightShift,
} from "./readme-cards.mjs";

const UPDATED_AT = "2026-09-01 01:30 UTC";

test("selectDiverseCommits filters merge noise and balances commits across repositories", () => {
  const commits = [
    { repo: "HF-CYGG/Y-Link", message: "Merge pull request #198 from feature", date: "2026-11-22T10:00:00Z" },
    { repo: "HF-CYGG/Y-Link", message: "fix(client): 补齐深色模式提示", date: "2026-11-22T09:00:00Z" },
    { repo: "HF-CYGG/Y-Link", message: "test(client): 覆盖订单恢复", date: "2026-11-22T08:00:00Z" },
    { repo: "HF-CYGG/Y-Link", message: "docs: 更新发布历史", date: "2026-11-22T07:00:00Z" },
    { repo: "HF-CYGG/LumaSR", message: "Update README.md", date: "2026-10-27T10:00:00Z" },
    { repo: "HF-CYGG/LumaSR", message: "feat: 支持 Real-ESRGAN 模型", date: "2026-10-26T10:00:00Z" },
    { repo: "HF-CYGG/EquipTrack", message: "fix: 优化物资借还审批流", date: "2026-09-10T10:00:00Z" },
    { repo: "HF-CYGG/Dawn-Course", message: "Add files via upload", date: "2026-09-03T18:36:00Z" },
    { repo: "HF-CYGG/Dawn-Course", message: "chore(release): 准备 v1.0.6.1 发布", date: "2026-09-03T18:16:00Z" },
    { repo: "HF-CYGG/CtxSift", message: "chore: 收口 v1.1.0-alpha 闭环文档", date: "2026-07-07T22:07:00Z" },
  ];

  const selected = selectDiverseCommits(commits, { limit: 6 });

  assert.ok(selected.every((item) => !item.message.startsWith("Merge pull request")));
  assert.ok(selected.every((item) => item.message !== "Add files via upload"));
  assert.ok(selected.every((item) => item.message !== "Update README.md"));
  const repos = new Set(selected.map((item) => item.repo));
  assert.ok(repos.has("HF-CYGG/Y-Link"));
  assert.ok(repos.has("HF-CYGG/LumaSR"));
  assert.ok(repos.has("HF-CYGG/Dawn-Course"));
  assert.ok(repos.has("HF-CYGG/CtxSift"));
  // 单一仓库不会刷满 6 行
  assert.ok(selected.filter((item) => item.repo === "HF-CYGG/Y-Link").length <= 2);
});

test("recent commits card is accessible, theme-aware, escaped, and compact", () => {
  const commits = Array.from({ length: 7 }, (_, index) => ({
    repo: `HF-CYGG/project-${index + 1}`,
    sha: `${index + 1}`.repeat(40),
    message:
      index === 0
        ? "fix: <script> & keep the profile safe"
        : `docs: update project ${index + 1}`,
    date: `2026-09-0${index + 1}T00:00:00Z`,
  }));

  const svg = renderRecentCommitsCard(commits, { updatedAt: UPDATED_AT });

  assert.match(svg, /^<svg\b/);
  assert.match(svg, /width="560" height="248"/);
  assert.match(svg, /id="gh-dark-mode-only"/);
  assert.match(svg, /role="img"/);
  assert.match(svg, /近期提交/);
  assert.match(svg, /project-7/);
  assert.match(svg, /class="badge-warm"/);
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /Synced 2026-09-01 01:30 UTC/);
});

test("project pulse card differentiates real total commits, renders language dots and stars", () => {
  const card = renderProjectPulseCard(
    [
      {
        name: "HF-CYGG/Dawn-Course",
        count: 256,
        stars: 51,
        language: "Kotlin",
        pushedAt: "2026-12-14T00:00:00Z",
      },
      {
        name: "HF-CYGG/Y-Link",
        count: 64,
        stars: 5,
        language: "TypeScript",
        pushedAt: "2026-11-22T00:00:00Z",
      },
      {
        name: "HF-CYGG/quiet-project",
        count: 0,
        stars: 0,
        language: null,
        pushedAt: "2026-01-01T00:00:00Z",
      },
    ],
    { updatedAt: UPDATED_AT }
  );

  assert.match(card, /width="560" height="248"/);
  assert.match(card, /项目脉搏/);
  assert.match(card, /Dawn-Course/);
  assert.match(card, /256 commits/);
  assert.match(card, /★ 51/);
  assert.match(card, /fill="#A97BFF"/);
  assert.match(card, /class="bar-warm"/);
  assert.match(card, /width="152"/);
  // sqrt(64)/sqrt(256) = 0.5 -> width 76，真实区分长度
  assert.match(card, /width="76"/);
  assert.match(card, /quiet-project/);
  assert.match(card, /width="0"/);

  const empty = renderProjectPulseCard([], { updatedAt: UPDATED_AT });
  assert.match(empty, /No tracked project activity yet\./);
});

test("README embed keeps two theme-aware activity cards cleanly without redundant sub captions", () => {
  const markup = renderActivityCardsEmbed({
    recentCardPath: "assets/generated/recent-project-commits.svg",
    pulseCardPath: "assets/generated/project-pulse.svg",
  });

  assert.equal((markup.match(/<picture>/g) ?? []).length, 2);
  assert.equal((markup.match(/<img\b/g) ?? []).length, 2);
  assert.equal((markup.match(/width="49%"/g) ?? []).length, 2);
  assert.match(markup, /recent-project-commits\.svg#gh-dark-mode-only/);
  assert.match(markup, /project-pulse\.svg#gh-light-mode-only/);
  assert.doesNotMatch(markup, /<sub>|<details>/);
});

test("night shift summary formats natural Chinese footer subline", () => {
  const summary = summarizeNightShift([
    { repo: "HF-CYGG/CtxSift", date: "2026-12-14T16:30:00Z" },
    { repo: "HF-CYGG/Y-Link", date: "2026-12-14T06:00:00Z" },
  ]);

  assert.equal(summary.nightRatio, 50);
  assert.equal(
    formatNightSubline(summary),
    "最近更新于 CtxSift（2026-12-14），近期约 50% 的提交在深夜。"
  );
  assert.equal(
    formatNightSubline(null),
    "平时写点代码，拍点照片，飞飞无人机。"
  );
});

test("resolveActivityPulse classifies warm, steady, quiet, and resting tiers accurately", () => {
  const now = new Date("2026-12-15T08:00:00Z");

  const warm = summarizeNightShift(
    [{ repo: "HF-CYGG/LumaSR", date: "2026-12-15T05:30:00Z" }],
    now
  );
  assert.equal(warm.activityState, "warm");
  assert.equal(formatNightSubline(warm), "刚刚动过 LumaSR，杯里的茶还是热的。");

  const steady = summarizeNightShift(
    [{ repo: "HF-CYGG/Y-Link", date: "2026-12-14T16:00:00Z" }],
    now
  );
  assert.equal(steady.activityState, "steady");
  assert.match(formatNightSubline(steady), /最近更新于 Y-Link/);

  const quiet = summarizeNightShift(
    [{ repo: "HF-CYGG/Dawn-Course", date: "2026-12-08T10:00:00Z" }],
    now
  );
  assert.equal(quiet.activityState, "quiet");
  assert.match(formatNightSubline(quiet), /这几天没怎么动键盘/);

  const resting = summarizeNightShift(
    [{ repo: "HF-CYGG/EquipTrack", date: "2026-11-20T10:00:00Z" }],
    now
  );
  assert.equal(resting.activityState, "resting");
  assert.match(formatNightSubline(resting), /夜喵正在窗边打盹/);

  assert.equal(resolveActivityPulse([], now).state, "resting");
});

test("README follows four-act editorial architecture with preserved core stats and real screenshots", async () => {
  const readme = await fs.readFile(new URL("../README.md", import.meta.url), "utf8");

  const headings = ["## 项目", "## 技术栈", "## 动态"];
  for (let index = 1; index < headings.length; index += 1) {
    assert.ok(
      readme.indexOf(headings[index - 1]) < readme.indexOf(headings[index]),
      `${headings[index - 1]} should appear before ${headings[index]}`
    );
  }

  assert.doesNotMatch(readme, /## About|## How I Build|## Contact/);
  assert.doesNotMatch(readme, /skillicons\.dev|img\.shields\.io\/badge\//);
  assert.doesNotMatch(readme, /<\/picture>\s+<\/a>/);
  assert.doesNotMatch(readme, /<sub>/);

  assert.match(readme, /assets\/generated\/hero-banner-dark\.svg/);
  assert.match(readme, /assets\/generated\/hero-banner-light\.svg/);
  assert.match(readme, /assets\/generated\/craft-diagram-dark\.svg/);
  assert.match(readme, /assets\/generated\/craft-diagram-light\.svg/);
  assert.match(readme, /assets\/generated\/footer-banner-dark\.svg/);
  assert.match(readme, /assets\/generated\/footer-banner-light\.svg/);
  assert.match(readme, /assets\/generated\/night-rhythm-dark\.svg/);
  assert.match(readme, /assets\/generated\/night-rhythm-light\.svg/);
  assert.match(readme, /<!-- GUESTBOOK_DRAWER:START -->/);
  assert.match(readme, /assets\/generated\/guestbook-constellation-dark\.svg/);
  assert.match(readme, /assets\/generated\/guestbook-constellation-light\.svg/);
  assert.match(readme, /issues\/new\?title=lamp%3A/);
  assert.match(readme, /issues\/new\?title=note%3A/);

  for (const slug of ["dawn-course", "lumasr", "y-link", "equiptrack"]) {
    assert.match(readme, new RegExp(`featured-${slug}-dark\\.svg`));
    assert.match(readme, new RegExp(`featured-${slug}-light\\.svg`));
  }
  assert.match(readme, /<details>/);
  assert.match(readme, /CtxSift/);

  assert.match(readme, /assets\/generated\/github-overview\.svg#gh-dark-mode-only/);
  assert.match(readme, /assets\/generated\/github-languages\.svg#gh-dark-mode-only/);
  assert.match(
    readme,
    /tokscale\.ai\/api\/embed\/HF-CYGG\/svg\?rank=percent&amp;tokens=full&amp;cost=full/
  );
  assert.match(readme, /<!-- RECENT_ACTIVITY:START -->/);
  assert.match(readme, /recent-project-commits\.svg#gh-dark-mode-only/);
  assert.match(readme, /project-pulse\.svg#gh-dark-mode-only/);

  assert.match(
    readme,
    /<samp>[\s\S]*Noctis-Portfolio[\s\S]*gitee\.com\/YeMiao_cats[\s\S]*mailto:yyh1677696627@outlook\.com[\s\S]*<\/samp>/
  );
});
