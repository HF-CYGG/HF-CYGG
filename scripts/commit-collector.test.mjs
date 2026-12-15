import assert from "node:assert/strict";
import test from "node:test";

import {
  aggregateReposActivity,
  collectAllReposActivity,
  isBotCommit,
  isIgnoredBranch,
  normalizeGraphqlRepoNode,
} from "./commit-collector.mjs";

test("isIgnoredBranch and isBotCommit filter automated dependency noise while keeping real branch work", () => {
  assert.equal(isIgnoredBranch("dependabot/gradle/agp-9.4.0"), true);
  assert.equal(isIgnoredBranch("renovate/vite-7.x"), true);
  assert.equal(isIgnoredBranch("gh-pages"), true);
  assert.equal(isIgnoredBranch("main"), false);
  assert.equal(isIgnoredBranch("codex/dawn-course-2-0"), false);
  assert.equal(isIgnoredBranch("CYGG/llm-self-healing"), false);

  assert.equal(isBotCommit({ authorLogin: "dependabot[bot]" }), true);
  assert.equal(isBotCommit({ authorName: "github-actions[bot]" }), true);
  assert.equal(
    isBotCommit({ authorEmail: "49699333+dependabot[bot]@users.noreply.github.com" }),
    true
  );
  // 本地未绑定 GitHub 账号或 AI 协同提交均应保留
  assert.equal(
    isBotCommit({ authorLogin: null, authorName: "夜喵cats", authorEmail: "local@dev" }),
    false
  );
  assert.equal(
    isBotCommit({ authorLogin: "HF-CYGG", authorName: "夜喵cats" }),
    false
  );
});

test("aggregateReposActivity merges all branches, deduplicates shared ancestors, and excludes profile repo", () => {
  const result = aggregateReposActivity(
    [
      {
        nameWithOwner: "HF-CYGG/HF-CYGG",
        isArchived: false,
        pushedAt: "2026-12-15T01:00:00Z",
        stars: 0,
        language: "JavaScript",
        defaultBranch: "main",
        branches: [
          {
            name: "main",
            totalCount: 1700,
            commits: [
              {
                sha: "profile1",
                message: "docs: update README cards",
                date: "2026-12-15T01:00:00Z",
                authorLogin: "github-actions[bot]",
              },
            ],
          },
        ],
      },
      {
        nameWithOwner: "HF-CYGG/Dawn-Course",
        isArchived: false,
        pushedAt: "2026-12-14T12:23:00Z",
        stars: 51,
        language: "Kotlin",
        defaultBranch: "main",
        branches: [
          {
            name: "main",
            totalCount: 545,
            commits: [
              {
                sha: "shared-sha",
                message: "chore(release): v1.0.6.1",
                date: "2026-09-03T18:36:00Z",
                authorLogin: "HF-CYGG",
              },
            ],
          },
          {
            name: "codex/dawn-course-2-0",
            totalCount: 584,
            commits: [
              {
                sha: "feature-sha",
                message: "feat: 重构 2.0 课表渲染管线\n\n详细说明",
                date: "2026-12-14T12:22:21Z",
                authorLogin: "HF-CYGG",
              },
              {
                sha: "shared-sha",
                message: "chore(release): v1.0.6.1",
                date: "2026-09-03T18:36:00Z",
                authorLogin: "HF-CYGG",
              },
            ],
          },
          {
            name: "dependabot/gradle/agp-9.4.0",
            totalCount: 546,
            commits: [
              {
                sha: "dep-sha",
                message: "chore(deps): bump agp",
                date: "2026-12-14T23:00:00Z",
                authorLogin: "dependabot[bot]",
              },
            ],
          },
        ],
      },
      {
        nameWithOwner: "HF-CYGG/empty-repo",
        isArchived: false,
        pushedAt: "2025-01-01T00:00:00Z",
        stars: 0,
        language: null,
        defaultBranch: "main",
        branches: [],
      },
    ],
    { excludedRepos: new Set(["HF-CYGG/HF-CYGG"]) }
  );

  assert.equal(result.repoStats.length, 1);
  assert.equal(result.repoStats[0].name, "HF-CYGG/Dawn-Course");
  // 取所有有效分支的最大深度（584 > 545），不受 dependabot 分支干扰
  assert.equal(result.repoStats[0].count, 584);
  assert.equal(result.repoStats[0].pushedAt, "2026-12-14T12:22:21Z");

  // 共享祖先 shared-sha 只保留一条，dependabot 分支提交已剔除
  assert.equal(result.allCommits.length, 2);
  assert.equal(result.allCommits[0].sha, "feature-sha");
  assert.equal(result.allCommits[0].branch, "codex/dawn-course-2-0");
  assert.equal(result.allCommits[0].message, "feat: 重构 2.0 课表渲染管线");
  assert.equal(result.allCommits[1].sha, "shared-sha");
  assert.equal(result.allCommits[1].branch, "main");
});

test("collectAllReposActivity paginates GraphQL repos and extra branches cleanly", async () => {
  const calls = [];
  const mockFetch = async (url, options) => {
    const payload = JSON.parse(options.body);
    calls.push({ url, variables: payload.variables });

    if (payload.query.includes("repository(owner:")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            repository: {
              refs: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  {
                    name: "feat/extra-branch",
                    target: {
                      oid: "extra1",
                      committedDate: "2026-12-14T15:00:00Z",
                      history: {
                        totalCount: 210,
                        nodes: [
                          {
                            oid: "extra1",
                            messageHeadline: "feat: 覆盖超过 50 个分支的续页拉取",
                            committedDate: "2026-12-14T15:00:00Z",
                            author: { name: "夜喵cats", email: "dev@example.com", user: { login: "HF-CYGG" } },
                          },
                        ],
                      },
                    },
                  },
                ],
              },
            },
          },
        }),
      };
    }

    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          user: {
            repositories: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  nameWithOwner: "HF-CYGG/DawnCourse-server",
                  isArchived: false,
                  pushedAt: "2026-12-14T12:51:00Z",
                  stargazerCount: 0,
                  primaryLanguage: { name: "JavaScript" },
                  defaultBranchRef: { name: "main" },
                  refs: {
                    pageInfo: { hasNextPage: true, endCursor: "branch-cursor-1" },
                    nodes: [
                      {
                        name: "main",
                        target: {
                          oid: "main1",
                          committedDate: "2026-12-14T12:50:00Z",
                          history: {
                            totalCount: 192,
                            nodes: [
                              {
                                oid: "main1",
                                messageHeadline: "fix: 服务端修复管道加固",
                                committedDate: "2026-12-14T12:50:00Z",
                                author: { name: "夜喵cats", email: "dev@example.com", user: { login: "HF-CYGG" } },
                              },
                            ],
                          },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      }),
    };
  };

  const result = await collectAllReposActivity({
    username: "HF-CYGG",
    token: "fake-token",
    headers: { Authorization: "Bearer fake-token" },
    fetchImpl: mockFetch,
  });

  assert.equal(result.source, "graphql");
  assert.equal(calls.length, 2);
  assert.equal(result.repoStats[0].name, "HF-CYGG/DawnCourse-server");
  assert.equal(result.repoStats[0].count, 210);
  assert.equal(result.allCommits[0].sha, "extra1");
  assert.equal(result.allCommits[1].sha, "main1");
});

test("collectAllReposActivity falls back to REST across all public repos and branches when GraphQL fails", async () => {
  const mockFetch = async (url) => {
    if (url.endsWith("/graphql")) {
      return {
        ok: false,
        status: 502,
        json: async () => ({ errors: [{ message: "Bad Gateway" }] }),
      };
    }
    if (url.includes("/users/HF-CYGG/repos")) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => [
          {
            full_name: "HF-CYGG/Dawn-Course",
            private: false,
            fork: false,
            archived: false,
            pushed_at: "2026-12-14T12:23:00Z",
            stargazers_count: 51,
            language: "Kotlin",
            default_branch: "main",
          },
        ],
      };
    }
    if (url.includes("/repos/HF-CYGG/Dawn-Course/branches")) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => [
          { name: "main" },
          { name: "codex/dawn-course-2-0" },
          { name: "dependabot/gradle/agp" },
        ],
      };
    }
    if (/[?&]per_page=1(?:&|$)/.test(url)) {
      const count = url.includes("codex") ? 584 : 545;
      return {
        ok: true,
        status: 200,
        headers: new Headers({
          link: `<https://api.github.com/repos/HF-CYGG/Dawn-Course/commits?page=${count}>; rel="last"`,
        }),
        json: async () => [{}],
      };
    }
    if (url.includes("sha=codex")) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => [
          {
            sha: "branch-commit",
            commit: {
              message: "feat: 2.0 新分支提交",
              committer: { date: "2026-12-14T12:22:21Z" },
              author: { name: "夜喵cats", email: "dev@example.com" },
            },
            author: { login: "HF-CYGG" },
          },
        ],
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => [
        {
          sha: "main-commit",
          commit: {
            message: "chore: main 提交",
            committer: { date: "2026-09-03T18:36:00Z" },
            author: { name: "夜喵cats", email: "dev@example.com" },
          },
          author: { login: "HF-CYGG" },
        },
      ],
    };
  };

  const result = await collectAllReposActivity({
    username: "HF-CYGG",
    token: "fake-token",
    fetchImpl: mockFetch,
  });

  assert.equal(result.source, "rest");
  assert.equal(result.repoStats[0].count, 584);
  assert.equal(result.allCommits.length, 2);
  assert.equal(result.allCommits[0].sha, "branch-commit");
  assert.equal(result.allCommits[0].branch, "codex/dawn-course-2-0");
});

test("normalizeGraphqlRepoNode handles missing optional fields gracefully", () => {
  const normalized = normalizeGraphqlRepoNode({
    nameWithOwner: "HF-CYGG/Sample",
    refs: { nodes: [{ name: "main", target: {} }] },
  });
  assert.equal(normalized.nameWithOwner, "HF-CYGG/Sample");
  assert.equal(normalized.branches[0].totalCount, 0);
  assert.deepEqual(normalized.branches[0].commits, []);
});
