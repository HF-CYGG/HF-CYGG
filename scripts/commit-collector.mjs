const API_BASE = "https://api.github.com";

const IGNORED_BRANCH_PATTERNS = [
  /^dependabot\//i,
  /^renovate\//i,
  /^snyk-/i,
  /^gh-pages$/i,
];

const BOT_AUTHOR_PATTERN =
  /\[bot\]$|^dependabot$|^github-actions$|^renovate$|^snyk-bot$/i;

const REPOS_ACTIVITY_QUERY = `
query($login: String!, $cursor: String, $commitsPerBranch: Int!) {
  user(login: $login) {
    repositories(
      first: 25
      after: $cursor
      ownerAffiliations: OWNER
      isFork: false
      privacy: PUBLIC
      orderBy: { field: PUSHED_AT, direction: DESC }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        nameWithOwner
        isArchived
        pushedAt
        stargazerCount
        primaryLanguage {
          name
        }
        defaultBranchRef {
          name
        }
        refs(refPrefix: "refs/heads/", first: 50) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            name
            target {
              ... on Commit {
                oid
                committedDate
                history(first: $commitsPerBranch) {
                  totalCount
                  nodes {
                    oid
                    messageHeadline
                    committedDate
                    author {
                      name
                      email
                      user {
                        login
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
`;

const REPO_MORE_BRANCHES_QUERY = `
query($owner: String!, $name: String!, $cursor: String!, $commitsPerBranch: Int!) {
  repository(owner: $owner, name: $name) {
    refs(refPrefix: "refs/heads/", first: 50, after: $cursor) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        target {
          ... on Commit {
            oid
            committedDate
            history(first: $commitsPerBranch) {
              totalCount
              nodes {
                oid
                messageHeadline
                committedDate
                author {
                  name
                  email
                  user {
                    login
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
`;

/**
 * 取提交说明首行并去除首尾空白。
 */
export function shortCommitMessage(message) {
  return String(message ?? "").split("\n")[0].trim();
}

/**
 * 过滤自动依赖升级分支与静态站点产物分支，避免机器人提交污染动态。
 */
export function isIgnoredBranch(branchName) {
  const name = String(branchName ?? "").trim();
  if (!name) return true;
  return IGNORED_BRANCH_PATTERNS.some((pattern) => pattern.test(name));
}

/**
 * 过滤 GitHub Actions / Dependabot / Renovate 等机器人自动提交。
 */
export function isBotCommit(commit) {
  const login = String(commit?.authorLogin ?? "").trim();
  const name = String(commit?.authorName ?? "").trim();
  const email = String(commit?.authorEmail ?? "").trim();

  if (login && BOT_AUTHOR_PATTERN.test(login)) return true;
  if (name && BOT_AUTHOR_PATTERN.test(name)) return true;
  if (/\[bot\]@users\.noreply\.github\.com$/i.test(email)) return true;
  return false;
}

/**
 * 汇总单个或多个仓库的多分支提交：按 sha 去重、过滤机器人提交，
 * 并取仓库全部有效分支的最大提交深度与最新真实提交时间。
 */
export function aggregateReposActivity(
  repos = [],
  { excludedRepos = new Set() } = {}
) {
  const excludedLower = new Set(
    Array.from(excludedRepos, (item) => String(item).toLowerCase())
  );
  const allCommits = [];
  const repoStats = [];
  let totalReposScanned = 0;
  let totalBranchesScanned = 0;

  for (const repo of repos) {
    const fullName = String(repo?.nameWithOwner ?? "").trim();
    if (!fullName || repo.isArchived || excludedLower.has(fullName.toLowerCase())) {
      continue;
    }

    totalReposScanned += 1;
    const defaultBranch = repo.defaultBranch ?? null;
    const dedupBySha = new Map();
    let maxBranchCommits = 0;
    let latestRealDateMs = -Infinity;
    let latestRealDate = null;

    for (const branch of repo.branches ?? []) {
      if (isIgnoredBranch(branch?.name)) {
        continue;
      }
      totalBranchesScanned += 1;

      const branchTotal = Number(branch?.totalCount ?? 0);
      if (Number.isFinite(branchTotal) && branchTotal > maxBranchCommits) {
        maxBranchCommits = branchTotal;
      }

      for (const raw of branch?.commits ?? []) {
        const sha = String(raw?.sha ?? "").trim();
        if (!sha || isBotCommit(raw)) {
          continue;
        }

        const date = raw?.date ?? null;
        const ms = new Date(date).getTime();
        if (Number.isNaN(ms)) {
          continue;
        }

        if (ms > latestRealDateMs) {
          latestRealDateMs = ms;
          latestRealDate = date;
        }

        const existing = dedupBySha.get(sha);
        if (!existing || (defaultBranch && branch.name === defaultBranch)) {
          dedupBySha.set(sha, {
            repo: fullName,
            branch: branch.name,
            sha,
            message: shortCommitMessage(raw.message),
            date,
          });
        }
      }
    }

    const repoCommits = Array.from(dedupBySha.values()).sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );
    const totalCount = Math.max(maxBranchCommits, repoCommits.length);

    // 跳过尚未产生任何提交的空仓库
    if (totalCount === 0 && repoCommits.length === 0) {
      continue;
    }

    repoStats.push({
      name: fullName,
      count: totalCount,
      stars: Number(repo.stars ?? 0),
      language: repo.language ?? null,
      pushedAt: latestRealDate ?? repo.pushedAt ?? null,
    });
    allCommits.push(...repoCommits);
  }

  allCommits.sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );

  return {
    allCommits,
    repoStats,
    totalReposScanned,
    totalBranchesScanned,
  };
}

/**
 * 将 GraphQL 原始仓库节点转换为标准化的多分支输入结构。
 */
export function normalizeGraphqlRepoNode(node) {
  const branches = (node?.refs?.nodes ?? []).map((ref) => {
    const target = ref?.target ?? {};
    const history = target?.history ?? {};
    const commits = (history.nodes ?? []).map((item) => ({
      sha: item?.oid,
      message: item?.messageHeadline,
      date: item?.committedDate,
      authorLogin: item?.author?.user?.login ?? null,
      authorName: item?.author?.name ?? null,
      authorEmail: item?.author?.email ?? null,
    }));

    return {
      name: ref?.name,
      totalCount: history.totalCount ?? commits.length,
      commits,
    };
  });

  return {
    nameWithOwner: node?.nameWithOwner,
    isArchived: Boolean(node?.isArchived),
    pushedAt: node?.pushedAt ?? null,
    stars: node?.stargazerCount ?? 0,
    language: node?.primaryLanguage?.name ?? null,
    defaultBranch: node?.defaultBranchRef?.name ?? null,
    branches,
  };
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index], index);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker())
  );
  return results;
}

async function githubGraphql(query, variables, headers, fetchImpl) {
  const res = await fetchImpl(`${API_BASE}/graphql`, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();

  if (!res.ok || body.errors?.length) {
    const reason = body.errors?.map((err) => err.message).join("; ");
    throw new Error(`GitHub GraphQL failed: ${res.status} ${reason ?? ""}`);
  }

  return body.data;
}

async function fetchRemainingBranchesGraphql({
  owner,
  name,
  initialCursor,
  commitsPerBranch,
  headers,
  fetchImpl,
}) {
  const extraNodes = [];
  let cursor = initialCursor;

  while (cursor) {
    const data = await githubGraphql(
      REPO_MORE_BRANCHES_QUERY,
      { owner, name, cursor, commitsPerBranch },
      headers,
      fetchImpl
    );
    const refs = data?.repository?.refs;
    extraNodes.push(...(refs?.nodes ?? []));
    cursor = refs?.pageInfo?.hasNextPage ? refs.pageInfo.endCursor : null;
  }

  return extraNodes;
}

async function collectViaGraphql({
  username,
  headers,
  excludedRepos,
  commitsPerBranch,
  fetchImpl,
}) {
  const rawNodes = [];
  let cursor = null;

  for (;;) {
    const data = await githubGraphql(
      REPOS_ACTIVITY_QUERY,
      { login: username, cursor, commitsPerBranch },
      headers,
      fetchImpl
    );
    const connection = data?.user?.repositories;
    const nodes = connection?.nodes ?? [];
    rawNodes.push(...nodes);

    if (!connection?.pageInfo?.hasNextPage || !connection?.pageInfo?.endCursor) {
      break;
    }
    cursor = connection.pageInfo.endCursor;
  }

  const normalizedRepos = [];
  for (const node of rawNodes) {
    if (node?.refs?.pageInfo?.hasNextPage && node?.refs?.pageInfo?.endCursor) {
      const [owner, name] = String(node.nameWithOwner ?? "").split("/");
      if (owner && name) {
        const extraRefs = await fetchRemainingBranchesGraphql({
          owner,
          name,
          initialCursor: node.refs.pageInfo.endCursor,
          commitsPerBranch,
          headers,
          fetchImpl,
        });
        node.refs.nodes = [...(node.refs.nodes ?? []), ...extraRefs];
      }
    }
    normalizedRepos.push(normalizeGraphqlRepoNode(node));
  }

  return {
    ...aggregateReposActivity(normalizedRepos, { excludedRepos }),
    source: "graphql",
  };
}

async function restFetch(url, headers, fetchImpl) {
  const res = await fetchImpl(url, { headers });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub REST failed: ${res.status} ${url}\n${text}`);
  }
  return res;
}

async function getBranchTotalCommitCountRest(repoFullName, branchName, headers, fetchImpl) {
  const res = await restFetch(
    `${API_BASE}/repos/${repoFullName}/commits?sha=${encodeURIComponent(branchName)}&per_page=1`,
    headers,
    fetchImpl
  );
  const linkHeader = res.headers.get("link") ?? "";
  const lastMatch = linkHeader.match(/[?&]page=(\d+)>;\s*rel="last"/);
  if (lastMatch) {
    return Number(lastMatch[1]);
  }
  const items = await res.json();
  return Array.isArray(items) ? items.length : 0;
}

async function collectViaRest({
  username,
  headers,
  excludedRepos,
  commitsPerBranch,
  fetchImpl,
}) {
  const excludedLower = new Set(
    Array.from(excludedRepos, (item) => String(item).toLowerCase())
  );
  const allRepos = [];

  for (let page = 1; ; page += 1) {
    const res = await restFetch(
      `${API_BASE}/users/${username}/repos?type=owner&sort=pushed&per_page=100&page=${page}`,
      headers,
      fetchImpl
    );
    const batch = await res.json();
    allRepos.push(...batch);
    if (!Array.isArray(batch) || batch.length < 100) {
      break;
    }
  }

  const candidateRepos = allRepos.filter(
    (repo) =>
      !repo.private &&
      !repo.fork &&
      !repo.archived &&
      !excludedLower.has(String(repo.full_name ?? "").toLowerCase())
  );

  const normalizedRepos = await mapWithConcurrency(candidateRepos, 4, async (repo) => {
    const branchList = [];
    for (let page = 1; ; page += 1) {
      const res = await restFetch(
        `${API_BASE}/repos/${repo.full_name}/branches?per_page=100&page=${page}`,
        headers,
        fetchImpl
      );
      const batch = await res.json();
      branchList.push(...batch);
      if (!Array.isArray(batch) || batch.length < 100) {
        break;
      }
    }

    const activeBranches = branchList.filter((b) => !isIgnoredBranch(b?.name));
    const branches = await mapWithConcurrency(activeBranches, 4, async (branch) => {
      try {
        const [commitsRes, totalCount] = await Promise.all([
          restFetch(
            `${API_BASE}/repos/${repo.full_name}/commits?sha=${encodeURIComponent(branch.name)}&per_page=${commitsPerBranch}`,
            headers,
            fetchImpl
          ),
          getBranchTotalCommitCountRest(
            repo.full_name,
            branch.name,
            headers,
            fetchImpl
          ).catch(() => 0),
        ]);
        const items = await commitsRes.json();
        return {
          name: branch.name,
          totalCount: totalCount || (Array.isArray(items) ? items.length : 0),
          commits: (Array.isArray(items) ? items : []).map((item) => ({
            sha: item?.sha,
            message: item?.commit?.message,
            date: item?.commit?.committer?.date ?? item?.commit?.author?.date,
            authorLogin: item?.author?.login ?? null,
            authorName: item?.commit?.author?.name ?? null,
            authorEmail: item?.commit?.author?.email ?? null,
          })),
        };
      } catch (error) {
        console.warn(`Skip ${repo.full_name}@${branch.name}: ${error.message}`);
        return { name: branch.name, totalCount: 0, commits: [] };
      }
    });

    return {
      nameWithOwner: repo.full_name,
      isArchived: Boolean(repo.archived),
      pushedAt: repo.pushed_at ?? null,
      stars: repo.stargazers_count ?? 0,
      language: repo.language ?? null,
      defaultBranch: repo.default_branch ?? null,
      branches,
    };
  });

  return {
    ...aggregateReposActivity(normalizedRepos, { excludedRepos }),
    source: "rest",
  };
}

/**
 * 采集用户全部公开原创未归档仓库的全分支提交（排除依赖机器人分支与自动化提交）。
 * 优先走 GitHub GraphQL（单次分页即可拿全，大幅减少 API 消耗），无 token 或异常时回退 REST。
 */
export async function collectAllReposActivity({
  username,
  token = null,
  headers = {},
  excludedRepos = new Set([`${username}/${username}`]),
  commitsPerBranch = 15,
  fetchImpl = fetch,
}) {
  if (token) {
    try {
      return await collectViaGraphql({
        username,
        headers,
        excludedRepos,
        commitsPerBranch,
        fetchImpl,
      });
    } catch (error) {
      console.warn(
        `GraphQL all-branch collection failed, falling back to REST: ${error.message}`
      );
    }
  }

  return collectViaRest({
    username,
    headers,
    excludedRepos,
    commitsPerBranch,
    fetchImpl,
  });
}
