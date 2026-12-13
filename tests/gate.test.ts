import { describe, expect, it } from "vitest";
import { decide } from "../src/gate.js";

const base = {
  eventName: "pull_request",
  baseRepo: "owner/repo",
  headRepo: "owner/repo",
  hasPullRequest: true,
  hasApiKey: true,
};

describe("decide", () => {
  it("runs on a same-repository pull_request with a key", () => {
    expect(decide(base)).toEqual({ run: true });
  });

  it("refuses pull_request_target, even with a key: that event exposes secrets to fork code", () => {
    const result = decide({ ...base, eventName: "pull_request_target" });
    expect(result).toEqual({
      run: false,
      level: "error",
      reason: expect.stringMatching(/pull_request_target/) as unknown,
    });
    // Its own reason, not the generic "only pull_request" one.
    expect(result).toMatchObject({
      reason: expect.stringMatching(/secrets on pull requests from forks/) as unknown,
    });
  });

  it("refuses events that are not pull requests", () => {
    expect(decide({ ...base, eventName: "push", hasPullRequest: false })).toMatchObject({
      run: false,
      level: "error",
    });
    expect(decide({ ...base, hasPullRequest: false })).toMatchObject({ run: false, level: "error" });
  });

  it("skips pull requests from forks before the key is used, with a notice and no failure", () => {
    const result = decide({ ...base, headRepo: "someone/fork" });
    expect(result).toMatchObject({ run: false, level: "notice" });
    expect(decide({ ...base, headRepo: undefined })).toMatchObject({ run: false, level: "notice" });
  });

  it("checks the fork before the key, so a fork never reads as 'missing key'", () => {
    const result = decide({ ...base, headRepo: "someone/fork", hasApiKey: false });
    expect(result).toMatchObject({ reason: expect.stringMatching(/fork/) as unknown });
  });

  it("skips with a notice when there is no key (e.g. Dependabot PRs)", () => {
    expect(decide({ ...base, hasApiKey: false })).toMatchObject({
      run: false,
      level: "notice",
      reason: expect.stringMatching(/ANTHROPIC_API_KEY/) as unknown,
    });
  });
});
