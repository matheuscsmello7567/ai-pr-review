import { describe, expect, it } from "vitest";
import {
  GitHubGateway,
  MAX_COMMENT_PAGES,
  MAX_FILE_PAGES,
  type GitHubRest,
} from "../src/adapters/github-gateway.js";

const ref = { owner: "o", repo: "r", number: 7 };

interface Comment {
  id: number;
  body?: string;
  user: { type: string; login: string } | null;
}

function fakeRest(
  files: { filename: string; patch?: string }[],
  comments: Comment[],
): { rest: GitHubRest; calls: { method: string; params: Record<string, unknown> }[] } {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const page = <T>(items: T[], params: { per_page: number; page: number }): T[] =>
    items.slice((params.page - 1) * params.per_page, params.page * params.per_page);
  const rest: GitHubRest = {
    pulls: {
      listFiles: (params) => {
        calls.push({ method: "listFiles", params });
        return Promise.resolve({ data: page(files, params) });
      },
    },
    issues: {
      listComments: (params) => {
        calls.push({ method: "listComments", params });
        return Promise.resolve({ data: page(comments, params) });
      },
      createComment: (params) => {
        calls.push({ method: "createComment", params });
        return Promise.resolve({});
      },
      updateComment: (params) => {
        calls.push({ method: "updateComment", params });
        return Promise.resolve({});
      },
    },
  };
  return { rest, calls };
}

describe("GitHubGateway", () => {
  it("lists every page of changed files", async () => {
    const files: { filename: string; patch?: string }[] = Array.from({ length: 150 }, (_, i) => ({
      filename: `f${String(i)}.ts`,
      patch: "+x",
    }));
    files.push({ filename: "logo.png" });
    const { rest, calls } = fakeRest(files, []);
    const result = await new GitHubGateway(rest, ref).listChangedFiles();
    expect(result).toHaveLength(151);
    expect(result.at(-1)).toEqual({ path: "logo.png", patch: undefined });
    expect(calls.filter((c) => c.method === "listFiles")).toHaveLength(2);
    expect(calls[0]?.params).toMatchObject({ owner: "o", repo: "r", pull_number: 7, per_page: 100, page: 1 });
  });

  it("stops at GitHub's 3000-file limit", async () => {
    const files = Array.from({ length: 3_100 }, (_, i) => ({ filename: `f${String(i)}`, patch: "+" }));
    const { rest, calls } = fakeRest(files, []);
    const result = await new GitHubGateway(rest, ref).listChangedFiles();
    expect(result).toHaveLength(3_000);
    expect(calls).toHaveLength(MAX_FILE_PAGES);
  });

  it("finds only a bot comment that starts with the marker", async () => {
    const comments: Comment[] = [
      { id: 1, body: "<!-- m --> pasted by a person", user: { type: "User", login: "someone" } },
      { id: 2, body: "other bot", user: { type: "Bot", login: "github-actions[bot]" } },
      { id: 3, user: null },
      { id: 4, body: "<!-- m -->\nours", user: { type: "Bot", login: "github-actions[bot]" } },
    ];
    const { rest } = fakeRest([], comments);
    expect(await new GitHubGateway(rest, ref).findOwnComment("<!-- m -->")).toBe(4);
  });

  it("ignores another app that posts the marker (delta-sev SEV-5)", async () => {
    const comments: Comment[] = [
      { id: 8, body: "<!-- m -->", user: { type: "Bot", login: "other-app[bot]" } },
    ];
    expect(
      await new GitHubGateway(fakeRest([], comments).rest, ref).findOwnComment("<!-- m -->"),
    ).toBeUndefined();
  });

  it("looks past the first page of comments, and gives up after the page cap", async () => {
    const filler = (n: number): Comment[] =>
      Array.from({ length: n }, (_, i) => ({
        id: 100 + i,
        body: "hi",
        user: { type: "User", login: "someone" },
      }));
    const later = [
      ...filler(100),
      { id: 9, body: "<!-- m -->", user: { type: "Bot", login: "github-actions[bot]" } },
    ];
    expect(await new GitHubGateway(fakeRest([], later).rest, ref).findOwnComment("<!-- m -->")).toBe(9);

    const { rest, calls } = fakeRest([], filler(100 * (MAX_COMMENT_PAGES + 1)));
    expect(await new GitHubGateway(rest, ref).findOwnComment("<!-- m -->")).toBeUndefined();
    expect(calls).toHaveLength(MAX_COMMENT_PAGES);
  });

  it("creates and updates comments on the pull request", async () => {
    const { rest, calls } = fakeRest([], []);
    const gateway = new GitHubGateway(rest, ref);
    await gateway.createComment("new");
    await gateway.updateComment(5, "edited");
    expect(calls).toEqual([
      { method: "createComment", params: { owner: "o", repo: "r", issue_number: 7, body: "new" } },
      { method: "updateComment", params: { owner: "o", repo: "r", comment_id: 5, body: "edited" } },
    ]);
  });
});
