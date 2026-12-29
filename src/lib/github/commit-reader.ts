import {
  formatUtcToWibTime,
  getJakartaDateParts,
  getJakartaDayUtcRange,
} from "@/domain/jakarta-time";
import type {
  CommitItem,
  RepoDailyCommitGroup,
  TrackedRepo,
} from "@/domain/types";
import type { FetchLike } from "@/lib/monev/oauth-login";

interface GitHubBranchDto {
  name: string;
}

interface GitHubCommitListDto {
  sha: string;
  commit: {
    message: string;
    author?: { name?: string; email?: string; date?: string } | null;
    committer?: { name?: string; email?: string; date?: string } | null;
  };
  author?: { login?: string | null } | null;
  committer?: { login?: string | null } | null;
}

interface GitHubCommitDetailDto {
  files?: Array<{ filename: string }>;
}

export interface AuthorFilterConfig {
  logins: string[];
  emails: string[];
}

export function getAuthorFilterFromEnv(): AuthorFilterConfig {
  const logins = (process.env.GITHUB_AUTHOR_LOGINS || "Resky89")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const emails = (
    process.env.GITHUB_AUTHOR_EMAILS || "reskyprabowo89@gmail.com"
  )
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  return { logins, emails };
}

export function parseGitHubRepoIdentifier(input: string): {
  owner: string;
  name: string;
  fullName: string;
} | null {
  const trimmed = input.trim().replace(/\.git$/i, "");
  const urlMatch = trimmed.match(
    /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?$/i,
  );
  if (urlMatch) {
    const owner = urlMatch[1];
    const name = urlMatch[2];
    return { owner, name, fullName: `${owner}/${name}` };
  }

  const slashMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (slashMatch) {
    const owner = slashMatch[1];
    const name = slashMatch[2];
    return { owner, name, fullName: `${owner}/${name}` };
  }

  return null;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "monev-magang-bot",
  };
}

export async function verifyGitHubRepoAccess(params: {
  owner: string;
  name: string;
  token?: string;
  fetchImpl?: FetchLike;
}): Promise<{ ok: true; fullName: string; defaultBranch: string } | { ok: false; message: string }> {
  const token = params.token ?? process.env.GITHUB_TOKEN?.trim();
  const fetchImpl = params.fetchImpl ?? fetch;

  if (!token) {
    return { ok: false, message: "GITHUB_TOKEN belum diatur di environment." };
  }

  const res = await fetchImpl(
    `https://api.github.com/repos/${params.owner}/${params.name}`,
    { headers: githubHeaders(token), signal: AbortSignal.timeout(15_000) },
  );

  if (res.status === 404) {
    return {
      ok: false,
      message: `Repository ${params.owner}/${params.name} tidak ditemukan atau token tidak punya akses.`,
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      message: `GitHub API error HTTP ${res.status} saat memverifikasi repo.`,
    };
  }

  const json = (await res.json()) as {
    full_name: string;
    default_branch: string;
  };
  return {
    ok: true,
    fullName: json.full_name,
    defaultBranch: json.default_branch,
  };
}

function isCommitByAuthor(
  commit: GitHubCommitListDto,
  filter: AuthorFilterConfig,
): boolean {
  const authorLogin = commit.author?.login?.toLowerCase();
  const committerLogin = commit.committer?.login?.toLowerCase();
  const authorEmail = commit.commit.author?.email?.toLowerCase();
  const committerEmail = commit.commit.committer?.email?.toLowerCase();

  if (authorLogin && filter.logins.includes(authorLogin)) return true;
  if (committerLogin && filter.logins.includes(committerLogin)) return true;
  if (authorEmail && filter.emails.includes(authorEmail)) return true;
  if (committerEmail && filter.emails.includes(committerEmail)) return true;

  return false;
}

function summarizeChangedAreas(filenames: string[]): string[] {
  const areas = new Set<string>();
  for (const file of filenames) {
    const parts = file.split("/").filter(Boolean);
    if (parts.length >= 2) {
      areas.add(parts.slice(0, 2).join("/"));
    } else if (parts.length === 1) {
      areas.add(parts[0]);
    }
  }
  return Array.from(areas).slice(0, 6);
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += limit) {
    const batch = items.slice(i, i + limit);
    const batchRes = await Promise.all(batch.map(worker));
    results.push(...batchRes);
  }
  return results;
}

export async function fetchDailyCommitsForRepo(params: {
  repo: Pick<TrackedRepo, "owner" | "name" | "fullName" | "alias">;
  dateStr: string;
  token?: string;
  authorFilter?: AuthorFilterConfig;
  fetchImpl?: FetchLike;
}): Promise<RepoDailyCommitGroup> {
  const token = params.token ?? process.env.GITHUB_TOKEN?.trim();
  const fetchImpl = params.fetchImpl ?? fetch;
  const filter = params.authorFilter ?? getAuthorFilterFromEnv();

  if (!token) {
    throw new Error("GITHUB_TOKEN belum diisi di environment variables.");
  }

  const { sinceIso, untilIso } = getJakartaDayUtcRange(params.dateStr);
  const headers = githubHeaders(token);

  // 1. Ambil seluruh branch di repository (hingga 100 branch)
  const branchesRes = await fetchImpl(
    `https://api.github.com/repos/${params.repo.owner}/${params.repo.name}/branches?per_page=100`,
    { headers, signal: AbortSignal.timeout(15_000) },
  );

  if (!branchesRes.ok) {
    throw new Error(
      `Gagal membaca daftar branch ${params.repo.fullName} (HTTP ${branchesRes.status}).`,
    );
  }

  const branches = (await branchesRes.json()) as GitHubBranchDto[];

  // 2. Scan seluruh branch pada rentang tanggal Jakarta hari ini
  const commitMap = new Map<
    string,
    {
      dto: GitHubCommitListDto;
      branches: Set<string>;
    }
  >();

  await mapWithConcurrency(branches, 6, async (branch) => {
    const url = new URL(
      `https://api.github.com/repos/${params.repo.owner}/${params.repo.name}/commits`,
    );
    url.searchParams.set("sha", branch.name);
    url.searchParams.set("since", sinceIso);
    url.searchParams.set("until", untilIso);
    url.searchParams.set("per_page", "50");

    const res = await fetchImpl(url.toString(), {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return;

    const list = (await res.json()) as GitHubCommitListDto[];
    for (const c of list) {
      if (!isCommitByAuthor(c, filter)) continue;
      // Abaikan merge commit otomatis yang tidak informatif jika pesan "Merge pull request" tanpa isi
      const existing = commitMap.get(c.sha);
      if (existing) {
        existing.branches.add(branch.name);
      } else {
        commitMap.set(c.sha, {
          dto: c,
          branches: new Set([branch.name]),
        });
      }
    }
  });

  // 3. Ambil ringkasan area file yang disentuh (maks 8 commit terbaru)
  const sortedEntries = Array.from(commitMap.values()).sort((a, b) => {
    const timeA = new Date(
      a.dto.commit.author?.date ?? a.dto.commit.committer?.date ?? 0,
    ).getTime();
    const timeB = new Date(
      b.dto.commit.author?.date ?? b.dto.commit.committer?.date ?? 0,
    ).getTime();
    return timeB - timeA;
  });

  const branchesTouchedSet = new Set<string>();
  const commits: CommitItem[] = [];

  await mapWithConcurrency(sortedEntries.slice(0, 10), 4, async (entry) => {
    const committedAtIso =
      entry.dto.commit.author?.date ??
      entry.dto.commit.committer?.date ??
      new Date().toISOString();
    const branchesArr = Array.from(entry.branches);
    branchesArr.forEach((b) => branchesTouchedSet.add(b));

    let changedAreas: string[] = [];
    try {
      const detailRes = await fetchImpl(
        `https://api.github.com/repos/${params.repo.owner}/${params.repo.name}/commits/${entry.dto.sha}`,
        { headers, signal: AbortSignal.timeout(15_000) },
      );
      if (detailRes.ok) {
        const detail = (await detailRes.json()) as GitHubCommitDetailDto;
        changedAreas = summarizeChangedAreas(
          (detail.files ?? []).map((f) => f.filename),
        );
      }
    } catch {
      // Abaikan jika gagal ambil detail statistik file
    }

    commits.push({
      sha: entry.dto.sha,
      shortSha: entry.dto.sha.slice(0, 7),
      message: entry.dto.commit.message.split("\n")[0].trim(),
      committedAtIso,
      committedAtWib: formatUtcToWibTime(committedAtIso),
      branches: branchesArr,
      changedAreas,
    });
  });

  // Urutkan ulang setelah async map
  commits.sort(
    (a, b) =>
      new Date(b.committedAtIso).getTime() -
      new Date(a.committedAtIso).getTime(),
  );

  return {
    repoFullName: params.repo.fullName,
    repoAlias: params.repo.alias,
    branchesTouched: Array.from(branchesTouchedSet),
    commits,
  };
}

export async function fetchTodayCommitsAcrossRepos(params: {
  repos: TrackedRepo[];
  dateStr?: string;
  token?: string;
  authorFilter?: AuthorFilterConfig;
  fetchImpl?: FetchLike;
}): Promise<{
  dateStr: string;
  groups: RepoDailyCommitGroup[];
  totalCommits: number;
}> {
  const dateStr = params.dateStr ?? getJakartaDateParts().dateStr;
  const activeRepos = params.repos.filter((r) => r.isActive);

  const groups = await mapWithConcurrency(activeRepos, 3, async (repo) => {
    try {
      return await fetchDailyCommitsForRepo({
        repo,
        dateStr,
        token: params.token,
        authorFilter: params.authorFilter,
        fetchImpl: params.fetchImpl,
      });
    } catch (err) {
      return {
        repoFullName: repo.fullName,
        repoAlias: repo.alias,
        branchesTouched: [],
        commits: [],
        error: err instanceof Error ? err.message : "Gagal membaca repo",
      };
    }
  });

  const totalCommits = groups.reduce((sum, g) => sum + g.commits.length, 0);
  return { dateStr, groups, totalCommits };
}
