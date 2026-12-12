import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClientMsg, ServerMsg } from "../../protocol/src/index.ts";
import { type AppOptions, createApp } from "../src/app.ts";
import { Store } from "../src/store.ts";
import { Vault } from "../src/vault.ts";

export type Of<T extends ServerMsg["type"]> = Extract<ServerMsg, { type: T }>;

/** A real server on a free port with its own data directory. */
export async function startServer(options: Partial<AppOptions> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "fermi-exchange-"));
  const app = createApp({
    store: new Store(dataDir),
    vault: new Vault(),
    allowedSeconds: [1, 60],
    questionsPerMatch: 2,
    revealMs: 100,
    tickMs: 20,
    ...options,
  });
  await new Promise<void>((resolve) => app.server.listen(0, resolve));
  const port = (app.server.address() as AddressInfo).port;
  return { app, dataDir, port, url: `ws://localhost:${port}/ws` };
}

/** A test client over a real WebSocket that keeps everything it receives. */
export class Client {
  ws: WebSocket;
  inbox: ServerMsg[] = [];
  closed: number | null = null;
  private waiters: (() => void)[] = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.addEventListener("message", (e) => {
      this.inbox.push(JSON.parse(String(e.data)));
      for (const wake of this.waiters.splice(0)) wake();
    });
    this.ws.addEventListener("close", (e) => {
      this.closed = e.code;
      for (const wake of this.waiters.splice(0)) wake();
    });
  }
  async open(hello: { token?: string; name?: string } = {}) {
    await new Promise((resolve) => this.ws.addEventListener("open", resolve, { once: true }));
    this.send({ type: "hello", ...hello });
    return this.next("welcome");
  }
  send(msg: ClientMsg | Record<string, unknown>) {
    this.ws.send(JSON.stringify(msg));
  }
  /** Where the inbox ends now: pass it as `from` to wait only for what comes later. */
  mark(): number {
    return this.inbox.length;
  }
  /** Waits for the next message of a type that satisfies `where`, from `from` onwards. */
  async next<T extends ServerMsg["type"]>(
    type: T,
    where: (m: Of<T>) => boolean = () => true,
    from = 0,
  ) {
    const deadline = Date.now() + 8000;
    for (;;) {
      const hit = this.inbox
        .slice(from)
        .find((m): m is Of<T> => m.type === type && where(m as Of<T>));
      if (hit) return hit;
      if (Date.now() > deadline) {
        throw new Error(`no ${type} within 8 s; got ${this.inbox.slice(from).map((m) => m.type)}`);
      }
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
        setTimeout(resolve, 200);
      });
    }
  }
  /** Sends a message and returns the first reply of the given type that comes after it. */
  async ask<T extends ServerMsg["type"]>(msg: ClientMsg | Record<string, unknown>, type: T) {
    const from = this.mark();
    this.send(msg);
    return this.next(type, () => true, from);
  }
  async untilClosed(): Promise<number> {
    const deadline = Date.now() + 8000;
    while (this.closed === null && Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
        setTimeout(resolve, 200);
      });
    }
    if (this.closed === null) throw new Error("the connection stayed open");
    return this.closed;
  }
  close() {
    this.ws.close();
  }
}
