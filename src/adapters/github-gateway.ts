import type { ChangedFile, PullRequestGateway } from "../ports.js";

// The slice of Octokit's REST client this adapter uses. Declaring it here keeps the
// adapter testable with a plain object and documents every call the action makes.
export interface GitHubRest {
  readonly pulls: {
    listFiles(params: {
      owner: string;
      repo: string;
      pull_number: number;
      per_page: number;
      page: number;
    }): Promise<{ data: readonly { filename: string; patch?: string | undefined }[] }>;
  };
  readonly issues: {
    listComments(params: {
      owner: string;
      repo: string;
      issue_number: number;
      per_page: number;
      page: number;
    }): Promise<{
      data: readonly {
        id: number;
        body?: string | undefined;
        user: { type: string; login: string } | null;
      }[];
    }>;
    createComment(params: {
      owner: string;
      repo: string;
      issue_number: number;
      body: string;
    }): Promise<unknown>;
    updateComment(params: {
      owner: string;
      repo: string;
      comment_id: number;
      body: string;
    }): Promise<unknown>;
  };
}

export interface PullRequestRef {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}

/** The identity behind the default `github-token` (GITHUB_TOKEN). */
export const BOT_LOGIN = "github-actions[bot]";

const PER_PAGE = 100;
/** GitHub's files endpoint stops at 3000 files; 30 pages of 100 cover it. */
export const MAX_FILE_PAGES = 30;
/** Comments scanned to find our own; a PR with more than 2000 comments gets a new one. */
export const MAX_COMMENT_PAGES = 20;

export class GitHubGateway implements PullRequestGateway {
  constructor(
    private readonly rest: GitHubRest,
    private readonly pr: PullRequestRef,
  ) {}

  async listChangedFiles(): Promise<readonly ChangedFile[]> {
    const files: ChangedFile[] = [];
    for (let page = 1; page <= MAX_FILE_PAGES; page++) {
      const { data } = await this.rest.pulls.listFiles({
        owner: this.pr.owner,
        repo: this.pr.repo,
        pull_number: this.pr.number,
        per_page: PER_PAGE,
        page,
      });
      files.push(...data.map((f) => ({ path: f.filename, patch: f.patch })));
      if (data.length < PER_PAGE) break;
    }
    return files;
  }

  async findOwnComment(marker: string): Promise<number | undefined> {
    for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
      const { data } = await this.rest.issues.listComments({
        owner: this.pr.owner,
        repo: this.pr.repo,
        issue_number: this.pr.number,
        per_page: PER_PAGE,
        page,
      });
      // Only our own bot's comment counts: neither a person nor another app that
      // pastes the marker can make the action overwrite their comment.
      const own = data.find(
        (c) => c.user?.type === "Bot" && c.user.login === BOT_LOGIN && c.body?.startsWith(marker) === true,
      );
      if (own !== undefined) return own.id;
      if (data.length < PER_PAGE) break;
    }
    return undefined;
  }

  async createComment(body: string): Promise<void> {
    await this.rest.issues.createComment({
      owner: this.pr.owner,
      repo: this.pr.repo,
      issue_number: this.pr.number,
      body,
    });
  }

  async updateComment(id: number, body: string): Promise<void> {
    await this.rest.issues.updateComment({ owner: this.pr.owner, repo: this.pr.repo, comment_id: id, body });
  }
}
