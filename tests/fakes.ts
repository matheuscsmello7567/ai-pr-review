import type {
  ChangedFile,
  CompletionRequest,
  CompletionResponse,
  LlmClient,
  Logger,
  PullRequestGateway,
} from "../src/ports.js";

export class FakeLlm implements LlmClient {
  readonly requests: CompletionRequest[] = [];
  constructor(private readonly respond: (request: CompletionRequest) => Promise<CompletionResponse>) {}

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
