// Every test runs offline. Any attempt to open a socket or call the global fetch
// fails loudly, so a test can never reach api.anthropic.com or api.github.com by mistake.
import net from "node:net";
import tls from "node:tls";
import { beforeEach } from "vitest";

export class NetworkBlockedError extends Error {}

const block = (): never => {
  throw new NetworkBlockedError("network access is blocked in tests");
};

beforeEach(() => {
  net.Socket.prototype.connect = block;
  (tls as { connect: unknown }).connect = block;
  globalThis.fetch = () => Promise.reject(new NetworkBlockedError("fetch is blocked in tests"));
});
