import type {
  ChangedFile,
  CompletionRequest,
  CompletionResponse,
  LlmClient,
  Logger,
  PullRequestGateway,
} from "../src/ports.js";

/** Rough stand-in for the API count: 4 characters per token. */
export const approxTokens = (request: CompletionRequest): number =>
  Math.ceil((request.system.length + request.user.length) / 4);

export class FakeLlm implements LlmClient {
  readonly requests: CompletionRequest[] = [];
  readonly counted: CompletionRequest[] = [];
  constructor(
    private readonly respond: (request: CompletionRequest) => Promise<CompletionResponse>,
    private readonly count: (request: CompletionRequest) => Promise<number> = (r) =>
      Promise.resolve(approxTokens(r)),
  ) {}

  countInputTokens(request: CompletionRequest): Promise<number> {
    this.counted.push(request);
    return this.count(request);
  }

  complete(request: CompletionRequest): Promise<CompletionResponse> {
    this.requests.push(request);
    return this.respond(request);
  }
}

export class FakePullRequest implements PullRequestGateway {
  readonly comments = new Map<number, string>();
  private nextId = 1;
  constructor(private readonly files: readonly ChangedFile[]) {}

  listChangedFiles(): Promise<readonly ChangedFile[]> {
    return Promise.resolve(this.files);
  }

  findOwnComment(marker: string): Promise<number | undefined> {
    for (const [id, body] of this.comments) {
      if (body.startsWith(marker)) return Promise.resolve(id);
    }
    return Promise.resolve(undefined);
  }

  createComment(body: string): Promise<void> {
    this.comments.set(this.nextId++, body);
    return Promise.resolve();
  }

  updateComment(id: number, body: string): Promise<void> {
    this.comments.set(id, body);
    return Promise.resolve();
  }
}

export class MemoryLogger implements Logger {
  readonly lines: string[] = [];
  info(message: string): void {
    this.lines.push(`info: ${message}`);
  }
  notice(message: string): void {
    this.lines.push(`notice: ${message}`);
  }
  warning(message: string): void {
    this.lines.push(`warning: ${message}`);
  }
}
