import { describe, expect, it } from "vitest";
import {
  fetchTodayCommitsAcrossRepos,
  parseGitHubRepoIdentifier,
} from "@/lib/github/commit-reader";
import type { FetchLike } from "@/lib/monev/oauth-login";

describe("GitHub Multi-Branch Commit Reader", () => {
  it("mem-parse URL GitHub dan format owner/name dengan benar", () => {
    expect(parseGitHubRepoIdentifier("Ahmadr127/website-azra")).toEqual({
      owner: "Ahmadr127",
      name: "website-azra",
      fullName: "Ahmadr127/website-azra",
    });
    expect(
      parseGitHubRepoIdentifier("https://github.com/Ahmadr127/plasma.git"),
    ).toEqual({
      owner: "Ahmadr127",
      name: "plasma",
      fullName: "Ahmadr127/plasma",
    });
  });

  it("memindai semua branch, memfilter hanya commit milik Resky89, dan mendeduplikasi SHA lintas branch", async () => {
    const mockFetch: FetchLike = async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());

      if (url.pathname === "/repos/Ahmadr127/website-azra/branches") {
        return new Response(
          JSON.stringify([{ name: "main" }, { name: "dev-resky" }]),
          { status: 200 },
        );
      }

      if (url.pathname === "/repos/Ahmadr127/website-azra/commits") {
        const sha = url.searchParams.get("sha");
        if (sha === "main") {
          return new Response(
            JSON.stringify([
              {
                sha: "aaaa1111bbbb2222",
                commit: {
                  message: "feat(jadwal): tambah filter tanggal",
                  author: { email: "reskyprabowo89@gmail.com", date: "2026-12-28T03:00:00Z" },
                },
                author: { login: "Resky89" },
              },
              {
                sha: "cccc3333dddd4444",
                commit: {
                  message: "fix: commit rekan tim",
                  author: { email: "ahmdrifai808@gmail.com", date: "2026-12-28T04:00:00Z" },
                },
                author: { login: "Ahmadr127" },
              },
            ]),
            { status: 200 },
          );
        }
        if (sha === "dev-resky") {
          return new Response(
            JSON.stringify([
              {
                // SHA sama seperti di main -> harus terdeduplikasi & branch digabung
                sha: "aaaa1111bbbb2222",
                commit: {
                  message: "feat(jadwal): tambah filter tanggal",
                  author: { email: "reskyprabowo89@gmail.com", date: "2026-12-28T03:00:00Z" },
                },
                author: { login: "Resky89" },
              },
            ]),
            { status: 200 },
          );
        }
      }

      if (
        url.pathname ===
        "/repos/Ahmadr127/website-azra/commits/aaaa1111bbbb2222"
      ) {
        return new Response(
          JSON.stringify({
            files: [{ filename: "resources/views/user/pages/buatjanjidokter.blade.php" }],
          }),
          { status: 200 },
        );
      }

      return new Response("[]", { status: 200 });
    };

    const res = await fetchTodayCommitsAcrossRepos({
      dateStr: "2026-12-28",
      token: "ghp_mock",
      authorFilter: {
        logins: ["resky89"],
        emails: ["reskyprabowo89@gmail.com"],
      },
      repos: [
        {
          id: "r1",
          owner: "Ahmadr127",
          name: "website-azra",
          fullName: "Ahmadr127/website-azra",
          alias: "website-azra",
          isActive: true,
          createdAt: "2026-12-28T00:00:00Z",
        },
      ],
      fetchImpl: mockFetch,
    });

    expect(res.totalCommits).toBe(1);
    expect(res.groups[0].repoAlias).toBe("website-azra");
    expect(res.groups[0].branchesTouched).toEqual(["main", "dev-resky"]);
    expect(res.groups[0].commits[0].branches).toEqual(["main", "dev-resky"]);
    expect(res.groups[0].commits[0].changedAreas).toContain("resources/views");
  });
});
