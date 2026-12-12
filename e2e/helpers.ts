import { expect, type Page } from "@playwright/test";

/** Clicks through the settlement screens until the match result shows. */
export async function playOut(page: Page): Promise<void> {
  const result = page.getByTestId("result");
  const next = page.getByRole("button", { name: "Next question" });
  await expect(async () => {
    if (await next.isVisible()) await next.click().catch(() => {});
    expect(await result.isVisible()).toBe(true);
  }).toPass({ timeout: 100_000, intervals: [300] });
}

export async function noSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * Opens a private table with no bots for a second player driven over a WebSocket, seats the
 * page at it and starts it. Returns that player.
 */
export async function tableWith(
  page: Page,
  baseURL: string,
  options: { seconds: number; category: "capitals" | "general" },
) {
  const other = await client(baseURL, "Other");
  other.send({ type: "create_table", bots: [], private: true, ...options });
  const made = (await other.next((m) => m.type === "table" && m.table !== null)).table as {
    code: string;
  };
  await page.goto(`/?seconds=${options.seconds}#join-${made.code}`);
  await expect(page.getByTestId("table-code")).toHaveText(made.code);
  other.send({ type: "start" });
  return other;
}

/** A player driven over a raw WebSocket, so the test controls exactly what it trades. */
async function client(baseURL: string, name: string) {
  const ws = new WebSocket(`${baseURL.replace("http", "ws")}/ws`);
  const inbox: { type: string; [key: string]: unknown }[] = [];
  ws.addEventListener("message", (event) => inbox.push(JSON.parse(String(event.data))));
  await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
  const send = (msg: object) => ws.send(JSON.stringify(msg));
  send({ type: "hello", name });
  const next = async (where: (m: (typeof inbox)[number]) => boolean) => {
    for (let i = 0; i < 100; i++) {
      const hit = inbox.find(where);
      if (hit) return hit;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`${name} waited 10 s for a message`);
  };
  return { send, next, close: () => ws.close() };
}
