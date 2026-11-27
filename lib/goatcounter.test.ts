// Tests for the GoatCounter client: rate-limit retries and the last-good-data fallback.
// Run with `npm test` (Node's built-in test runner; no extra dependencies).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { loadData } from "./goatcounter.ts";

type Reply = { status: number; body: unknown };
let calls: string[] = [];
let script: (path: string, n: number) => Reply;

const json = (status: number, body: unknown) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Every endpoint answers OK by default; a test can override some answers.
const ok = (path: string): Reply => {
  if (path === "/stats/total") return { status: 200, body: { total: 7, stats: [{ day: "2026-11-27", daily: 7 }] } };
  if (path === "/stats/hits") return { status: 200, body: { hits: [{ path: "/", title: "Home", count: 7, stats: [] }] } };
  return { status: 200, body: { stats: [] } };
};

beforeEach(() => {
  calls = [];
  process.env.GOATCOUNTER_TOKEN = "test-token";
  globalThis.fetch = (async (input: string | URL) => {
    const path = new URL(String(input)).pathname.replace("/api/v0", "");
    calls.push(path);
    const r = script(path, calls.filter((c) => c === path).length);
    return json(r.status, r.body);
  }) as typeof fetch;
});

test("retries a 429 after the delay the API asks for, then loads the data", async () => {
  script = (path, n) =>
    path === "/stats/hits" && n === 1 ? { status: 429, body: "rate limited exceeded; try again in 5ms" } : ok(path);
  const data = await loadData(7);
  assert.equal(data.total, 7);
  assert.equal(data.hits.length, 1);
  assert.equal(data.staleSince, undefined);
  assert.equal(calls.filter((c) => c === "/stats/hits").length, 2, "the rate-limited request is sent again");
});

test("shows the last good data, marked as stale, when the API fails afterwards", async () => {
  script = ok;
  await loadData(30);
  script = (path) => (path === "/stats/total" ? { status: 401, body: "unauthorized" } : ok(path));
  const data = await loadData(30);
  assert.equal(data.total, 7);
  assert.ok(data.staleSince, "stale data carries the time of the last good fetch");
});

test("fails clearly when the API errors and there is no earlier data", async () => {
  script = (path) => (path === "/stats/total" ? { status: 401, body: "unauthorized" } : ok(path));
  await assert.rejects(loadData(90), /GoatCounter \/stats\/total respondeu 401/);
});

test("does not retry errors that will not go away (4xx other than 429)", async () => {
  script = (path) => (path === "/stats/total" ? { status: 403, body: "forbidden" } : ok(path));
  await assert.rejects(loadData(365));
  assert.equal(calls.filter((c) => c === "/stats/total").length, 1);
});

test("uses demo data without a token, without calling the API", async () => {
  delete process.env.GOATCOUNTER_TOKEN;
  script = ok;
  const data = await loadData(7);
  assert.equal(data.demo, true);
  assert.equal(calls.length, 0);
});
