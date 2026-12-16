import assert from "node:assert/strict";
import test from "node:test";
import { collect, sample } from "../readings.mjs";
import { demo } from "../demo.mjs";
import { configRow, balance, monthlyBalance, initialFamily, validateAccounts } from "../public/providers.js";
import { buildPoolModel, asPoolPercentages } from "../public/charts.js";
import { activity, checkAccount } from "../public/workspace.js";

const hour = 3600_000;
const now = Date.UTC(2028, 0, 30, 12);
const resetAt = new Date(now + 24 * hour).toISOString();
const config = { accounts: [
  { id: "Studio", provider: "cursor", monthlyRemaining: 60, resetAt },
  { id: "Pro", provider: "copilot", budget: 1000, spent: 650, weight: 2.5, resetAt },
] };

test("monthly balances are independent from weekly and short windows", async () => {
  const rows = await collect(config, now);
  const point = sample(rows, now);
  assert.equal(point.copilot.capacity, 250);
  assert.equal(point.copilot.accounts[0].rem, 35);
  assert.equal(point.cursor.accounts[0].rem, 60);
  assert.ok(rows.every(a => a.seven_day_pct === undefined && a.five_hour_pct === undefined));
  const model = buildPoolModel({ provider: "copilot", accounts: [rows[1]], history: [point],
    nowMs: now, windowStartMs: now - hour, windowEndMs: now + 31 * 24 * hour,
    burnWindowHours: 3, futureMult: 1 });
  assert.equal(model.totalRemaining, 87.5);
  assert.equal(asPoolPercentages(model).totalRemaining, 35);
  assert.equal(model.burn.source, "month-avg");
  assert.equal(model.projection.nextReset.resetMs, Date.parse(resetAt));
  assert.deepEqual(model.projection.labels.map(p => p.ts), [Date.parse(resetAt), Date.UTC(2028, 1, 29, 12)]);
  const expired = await collect(config, Date.parse(resetAt));
  assert.ok(expired.every(a => balance(a) === null));
});

test("unavailable, invalid, depleted and over-budget readings are distinct", () => {
  assert.equal(monthlyBalance({ monthlyRemaining: 0 }), 0);
  assert.equal(monthlyBalance({ budget: 50, spent: 51 }), 0);
  assert.equal(monthlyBalance({ budget: 50, spent: 0 }), 100);
  for (const invalid of [{}, { budget: 0, spent: 0 }, { monthlyRemaining: 101 },
    { budget: 10, spent: -1 }, { budget: 1, spent: "1" }, { weeklyRemaining: 20 }]) {
    assert.equal(monthlyBalance(invalid), null);
  }
  assert.throws(() => validateAccounts([{ ...config.accounts[1], source: "cli" }]));
});

test("configuration export preserves sources, explicit weights and normalized snapshots", async () => {
  const automatic = { provider: "codex", id: "Local", source: "cli" };
  const rows = await collect({ accounts: [automatic, ...config.accounts,
    { provider: "antigravity", id: "Lab", gemini: { weeklyRemaining: 0 }, claude: { weeklyRemaining: 89 } },
    { provider: "claude", id: "Work", source: "statusline", weight: 0.5 },
  ] }, now, async () => ({ planType: "promax", seven_day_pct: 35, raw: "canary" }),
    async () => ({ seven_day_pct: 15, raw: "canary" }));
  const saved = rows.map(configRow);
  validateAccounts(saved);
  assert.deepEqual(saved[0], automatic);
  assert.deepEqual(saved[2], { ...config.accounts[1], source: "snapshot" });
  assert.deepEqual(saved[3].gemini, { weeklyRemaining: 0 });
  assert.deepEqual(saved[4], { provider: "claude", id: "Work", source: "statusline", weight: 0.5 });
  assert.doesNotMatch(JSON.stringify(saved), /canary|seven_day_pct|planType/);
  const [fixed] = await collect({ accounts: [{ ...automatic, weight: 1 }] }, now, async () => null);
  assert.equal(configRow(fixed).weight, 1);
});

test("diagnostics and activity reflect readings including zero and missing samples", async () => {
  const data = await demo(now);
  assert.equal(new Set(data.accounts.map(a => a.provider)).size, 6);
  assert.deepEqual(activity({ ...data, now }), Array(24).fill(4));
  assert.deepEqual(activity({ now, history: [{ ts: now }, { ts: now - hour * 30 }] }), [...Array(23).fill(0), 1]);
  assert.ok(data.accounts.every(a => checkAccount(a, now)[0] === "Reporting"));
  assert.equal(checkAccount({ provider: "cursor", monthlyRemaining: 0, monthlyResetAt: resetAt }, now)[0], "Reporting");
  assert.equal(checkAccount({ provider: "codex", source: "cli" }, now)[0], "Unavailable");
  assert.equal(checkAccount({ provider: "claude", source: "statusline" }, now)[0], "Waiting");
});

test("expired and ambiguous snapshots cannot silently become empty configuration rows", async () => {
  const rows = await collect({ accounts: [
    { id: "Expired", provider: "claude", weeklyRemaining: 31, resetAt: new Date(now).toISOString() },
    { id: "Both", provider: "copilot", monthlyRemaining: 88, budget: 100, spent: 44 },
    { id: "Work", provider: "antigravity", gemini: { weeklyRemaining: 110 }, claude: { weeklyRemaining: 0 } },
  ] }, now);
  assert.ok(rows.every(row => configRow(row).incomplete));
  assert.equal(balance(rows[1]), null);
  assert.equal(initialFamily(rows), "claude");
  assert.equal(checkAccount(rows[2], now)[0], "Partial");
  assert.equal(initialFamily([{ provider: "antigravity", geminiRemainingPct: 0, claudeRemainingPct: 30 }]), "gemini");
});

test("monthly forecasts include the next refill and keep the original month-end anchor", async () => {
  const [, account] = await collect(config, now);
  const forecast = (account, days) => buildPoolModel({ provider: "copilot", accounts: [account],
    history: [], nowMs: now, windowStartMs: now - hour, windowEndMs: now + days * 24 * hour,
    burnWindowHours: 3, futureMult: 1 });
  const long = forecast(account, 66);
  assert.deepEqual(long.projection.labels.map(p => p.ts), [
    Date.UTC(2028, 0, 31, 12), Date.UTC(2028, 1, 29, 12), Date.UTC(2028, 2, 31, 12),
  ]);
  const after = days => ({ ...account, monthlyResetAt: new Date(now + days * 24 * hour).toISOString() });
  const visible = forecast(after(14), 3);
  assert.equal(visible.projection.labels[0].ts, now + 14 * 24 * hour);
  assert.equal(visible.burn.suffix, "month avg");
  assert.ok(forecast(after(90), 3).burn.rate < 1);
  assert.equal(checkAccount(after(90), now)[0], "Check reset");
});

test("exports round percentages and exclude five-hour-only snapshot rows until corrected", async () => {
  const [a, b] = await collect({ accounts: [
    { provider: "claude", id: "A", weeklyRemaining: 12.3, fiveHourRemaining: 12.7 },
    { provider: "claude", id: "B", fiveHourRemaining: 37 },
  ] }, now);
  assert.equal(configRow(a).weeklyRemaining, 12.3);
  assert.equal(configRow(a).fiveHourRemaining, 12.7);
  assert.equal(configRow(b).incomplete, true);
  const rows = await collect(config, now);
  assert.doesNotMatch(JSON.stringify(sample(rows, now)), /"budget"|"spent"/);
});
