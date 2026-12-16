import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile, readFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { demo } from "../demo.mjs";
import { collect, parseGrok, sample } from "../readings.mjs";
import { parseQuota } from "../codex.mjs";
import { dashboard, monitor } from "../server.mjs";
import { buildPoolModel } from "../public/charts.js";

const now = Date.UTC(2026, 0, 1);
const hour = 3_600_000;
const cli = { id: "Day", provider: "codex", source: "cli" };
const row = { id: "One", provider: "claude", weeklyRemaining: 53, weight: 0.5 };

test("Codex can report a week in its primary window", () => {
  const primary = { usedPercent: 28, windowDurationMins: 10080, resetsAt: now / 1000 + 3600 };
  const limits = { rateLimitsByLimitId: { codex: { primary } } };
  const result = parseQuota({ limits });
  assert.equal(result.seven_day_pct, 28);
  assert.equal(result.seven_day_reset, new Date(now + hour).toISOString());
  assert.equal(result.five_hour_pct, null);
  assert.equal(parseQuota({ limits: { rateLimits: { limitId: "other", primary } } }), null);
});

test("Grok rejects missing, out-of-range and expired usage", () => {
  const read = fields => parseGrok(JSON.stringify({ status: "ok", ...fields }), now);
  assert.equal(read({ usedPercent: 58 }).seven_day_pct, 58);
  assert.equal(read({ usedPercent: 101 }), null);
  assert.equal(read({}), null);
  assert.equal(read({ usedPercent: 58, resetsAt: new Date(now - hour) }).seven_day_pct, null);
});

test("a malformed config cannot start any CLI", async () => {
  let called = false;
  for (const bad of [cli, { ...cli, id: "Other" }, { ...row, id: "<img>" },
    { ...row, id: "constructor" }, { ...row, weight: -1 }, { ...row, source: "cli" }]) {
    await assert.rejects(collect({ accounts: [cli, bad] }, now, () => { called = true; }));
  }
  assert.equal(called, false);
});

test("only allowed fields reach the browser, even if a CLI fails", async () => {
  const result = await collect({ accounts: [cli, { ...row, email: "hidden" },
    { ...cli, provider: "grok" }] }, now, async provider => {
    if (provider === "grok") throw Error("hidden");
    return { seven_day_pct: 0, details: "hidden", five_hour_pct: 100 };
  });
  assert.doesNotMatch(JSON.stringify(result), /hidden/);
  assert.equal(result[0].five_hour_pct, 100);
  assert.equal(result[2].probe_ok, false);
  const point = sample(result, now);
  assert.equal(point.codex.accounts[0].rem, 100);
  assert.equal(point.claude.capacity, 50);
  assert.equal(point.grok.accounts.length, 0);
});

test("missing reset times never invent weekly refills", async () => {
  const accounts = await collect({ accounts: [row] }, now);
  const model = buildPoolModel({ provider: "claude", accounts, history: [], nowMs: now,
    windowStartMs: now - hour, windowEndMs: now + hour * 240, burnWindowHours: 3, futureMult: 1 });
  assert.equal(model.projection.nextReset, null);
  assert.deepEqual(model.projection.labels, []);
});

test("a changed snapshot is re-read, history is private and survives a restart", async t => {
  const dir = await mkdtemp(join(tmpdir(), "hub-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const config = join(dir, "config.json"), store = join(dir, "store");
  const write = r => writeFile(config, JSON.stringify({ accounts: [r] }));
  await write({ ...row, extra: "hidden" });
  const read = await monitor(config, store);
  assert.equal((await read()).accounts[0].seven_day_pct, 47);
  const [name] = await readdir(store);
  const file = join(store, name);
  const saved = await readFile(file, "utf8");
  assert.doesNotMatch(saved, /hidden/);
  if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o777, 0o600);
  const [p] = JSON.parse(saved);
  await writeFile(file, JSON.stringify([{ ...p, ts: p.ts - 400 * hour }, { ...p, ts: p.ts - hour }]));
  await write({ ...row, weeklyRemaining: 0 });
  const next = await (await monitor(config, store))();
  assert.deepEqual(next.history.map(p => p.claude.accounts[0].rem), [53, 0]);
});

test("demo is deterministic and the HTTP surface is read-only", async t => {
  const data = await demo(now);
  assert.equal(data.accounts.length, 9);
  assert.equal(data.history.length, 961);
  assert.equal(data.history.at(-1).ts, now);
  assert.ok(data.accounts.every(a => a.source === "snapshot"));
  let state = { ...data, demo: true, now };
  const server = dashboard(() => state);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const get = (path, opts) => fetch("http://127.0.0.1:" + server.address().port + path, opts);
  for (const path of ["/", "/app.js", "/source.js", "/style.css", "/charts.js", "/icons.js", "/chart.css", "/providers.js", "/workspace.js", "/workspace.css", "/healthz"]) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    await response.text();
  }
  const overview = await get("/api/overview");
  assert.equal(overview.headers.get("cache-control"), "no-store");
  assert.equal((await overview.json()).accounts.length, 9);
  assert.equal((await get("/api/overview", { headers: { Origin: "https://example.org" } })).status, 403);
  assert.equal((await get("/", { method: "POST" })).status, 405);
  for (const path of ["/.git/config", "/example.json", "/server.mjs"]) assert.equal((await get(path)).status, 404);
  state = null;
  assert.equal((await get("/api/overview")).status, 503);
});

test("Codex promax defaults to 250% only for CLI readings and respects overrides", async () => {
  const read = async () => ({ planType: "promax", seven_day_pct: 36 });
  const [auto, manual] = await collect({ accounts: [cli, { ...row, provider: "codex", weight: undefined }] }, now, read);
  assert.equal(auto.quotaWeight, 2.5);
  assert.equal(manual.quotaWeight, 1);
  assert.equal(sample([auto], now).codex.capacity, 250);
  const [fixed] = await collect({ accounts: [{ ...cli, weight: 1 }] }, now, read);
  assert.equal(fixed.quotaWeight, 1);
  const [other] = await collect({ accounts: [cli] }, now, async () => ({ planType: "pro", seven_day_pct: 0 }));
  assert.equal(other.quotaWeight, 1);
});
