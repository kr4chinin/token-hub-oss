import assert from "node:assert/strict";
import test from "node:test";
import { asPoolPercentages, buildPoolModel, fmtDuration, fmtPct, fmtRate } from "../public/charts.js";

const hour = 3_600_000;
const now = Date.UTC(2026, 11, 12, 14);
const account = (id, used, hours = 72) => ({
  id: id,
  probe_ok: true,
  seven_day_pct: used,
  seven_day_reset: new Date(now + hours * hour).toISOString(),
});
const sample = (hoursAgo, remaining, capacity) => ({
  ts: now - hour * hoursAgo,
  claude: { remaining, capacity },
});
function model(accounts, options = {}) {
  return buildPoolModel({
    provider: "claude",
    accounts,
    history: [],
    nowMs: now,
    windowStartMs: now - 24 * hour,
    windowEndMs: now + 7 * 24 * hour,
    burnWindowHours: 1,
    futureMult: 1,
    ...options,
  });
}

test("a pool uses one 100% scale and account balances keep their own scale", () => {
  const raw = model([account("a", 34), account("b", 94), account("c", 100)]);
  const view = asPoolPercentages(raw);
  assert.equal(view.totalRemaining, 24);
  assert.equal(view.recordedAll.at(-1).rem, 24);
  assert.equal(view.projection.pts[0].rem, 24);
  assert.equal(view.projection.pts[0].accounts.a, 66);
  assert.equal(view.exhaustedCount, 1);
  assert.equal(raw.capacity, 300);
  assert.equal(raw.totalRemaining, 72);
  assert.ok(view.projection.pts.every((p) => p.rem >= 0 && p.rem <= 100));
});

test("historic points use their own capacity, losing an account does not count as drain", () => {
  const view = asPoolPercentages(model([account("a", 50)], {
    history: [sample(1, 100, 200), sample(0.5, 50, 100)],
  }));
  assert.deepEqual(view.recordedAll.map((p) => p.rem), [50, 50, 50]);
  assert.equal(view.burn.rate, 0);
  assert.equal(view.drain.avg24h, 0);
});

test("missing readings and disabled accounts are distinct from empty accounts", () => {
  const missing = [{ ...account("a", 0), probe_ok: false }, { ...account("b", 0), disabled: true }];
  assert.equal(asPoolPercentages(model([])), null);
  assert.equal(asPoolPercentages(model(missing)), null);
  const empty = asPoolPercentages(model([...missing, account("c", 100)]));
  assert.equal(empty.totalRemaining, 0);
  assert.equal(empty.activeCount, 1);
  assert.equal(empty.projection.poolEmptyAt, now);
  assert.equal(fmtPct(null), "—");
  assert.equal(fmtPct(0), "0%");
});

test("drain, reset amounts and tooltip jumps use the same units as the chart", () => {
  const raw = model([account("a", 70, 1), account("b", 30)], {
    history: [sample(1, 110, 200), sample(0.5, 105, 200)],
  });
  const view = asPoolPercentages(raw);
  assert.equal(view.burn.rate, 5);
  assert.equal(view.burn1h.rate, 5);
  assert.equal(view.effectiveBurn, 5);
  assert.equal(view.drain.peakBar.rate, 5);
  assert.equal(view.drain.avg24h, 5);
  assert.equal(view.drain.avgPts[0].rate, 5);
  assert.equal(view.projection.nextReset.delta, 40);
  assert.equal(view.projection.labels[0].delta, 40);
  assert.equal(view.projection.pts.find((p) => p.resetDelta).resetDelta, 40);
  assert.equal(view.projection.firstEmpty.id, "b");
  assert.equal(view.projection.firstEmpty.ms, 8 * hour);
});

test("a reset before depletion cancels a false run-out warning", () => {
  const view = asPoolPercentages(model([account("a", 98, 1)], {
    history: [sample(1, 3, 100), sample(0.5, 2.5, 100)],
    futureMult: 0.25,
  }));
  assert.equal(view.projection.firstEmpty, null);
  assert.equal(view.projection.poolEmptyAt, null);
  assert.equal(fmtDuration(hour), "1h");
});

test("Antigravity switches model families without reusing the previous balance", () => {
  const accounts = [
    { id: "a", geminiRemainingPct: 0.5, claudeRemainingPct: 80 },
    { id: "b", geminiRemainingPct: 95.5, claudeRemainingPct: 60 },
    { id: "c", forbidden: true, geminiRemainingPct: 100, claudeRemainingPct: 100 },
  ];
  const family = (agFamily) => asPoolPercentages(model(accounts, { provider: "antigravity", agFamily }));
  assert.equal(family("gemini").totalRemaining, 48);
  assert.equal(family("gemini").exhaustedCount, 0);
  assert.equal(family("claude").totalRemaining, 70);
});

test("weekly budget uses plan weights, even with an empty 5h window", () => {
  const accounts = [
    { ...account("max", 75.3, 1), quotaWeight: 0.5, five_hour_pct: 100 },
    account("ultra1", 100), account("ultra2", 7.5),
  ];
  const raw = model(accounts, { futureMult: 0 });
  assert.equal(raw.capacity, 250);
  assert.equal(fmtPct(raw.totalRemaining), "105%");
  assert.equal(fmtPct(asPoolPercentages(raw).totalRemaining), "42%");
  assert.equal(fmtPct(raw.projection.nextReset.delta), "38%");
  assert.equal(raw.projection.pts.find(p => p.resetDelta).accounts.max, 50);
  assert.equal(asPoolPercentages(raw).projection.pts.find(p => p.resetDelta).accounts.max, 100);
  assert.deepEqual(model([{ ...account("a", null), five_hour_pct: 5 }]).activeAccounts, []);
});

test("weighted history respects each plan at the time of measurement and handles upgrades", () => {
  const a = { ...account("codex", 68, 167), quotaWeight: 2.5 };
  const point = (ago, rem, weight) => ({
    ts: now - ago * hour,
    codex: { capacity: 100, remaining: rem, accounts: [{ id: a.id, rem, weight, reset: weight ? a.seven_day_reset : undefined }] },
  });
  const raw = model([a], { provider: "codex", history: [
    point(2, 2), point(1, 40), point(0.5, 36, 2.5),
  ] });
  assert.deepEqual(raw.recordedAll.map(p => p.rem), [2, 100, 90, 80]);
  assert.equal(raw.capacity, 250);
  assert.equal(fmtPct(raw.totalRemaining), "80%");
  assert.equal(fmtRate(raw.burn.rate), "20.0%/h");
  assert.equal(asPoolPercentages(raw).totalRemaining, 32);
  assert.equal(raw.projection.firstEmpty.ms, 4 * hour);
  assert.equal(raw.projection.nextReset.delta, 250);
  assert.equal(fmtPct(0), "0%");
  assert.equal(fmtPct(null), "—");
  assert.equal(fmtPct(0.2), "0.2%");
  assert.equal(fmtPct(raw.capacity), "250%");
  assert.equal(fmtPct(raw.projection.nextReset.delta), "250%");
  assert.equal(fmtPct(model([{ ...a, seven_day_pct: 69 }], { provider: "codex" }).totalRemaining), "78%");
  assert.equal(model([a], {provider: "codex", history: [point(1, 88, 1)]}).burn.rate, 0);
});

test("legacy Claude history matches by id and does not depend on priority order", () => {
  const history = [{ts: now - hour, claude: {capacity: 200, remaining: 140,
    accounts: [{id:"a",rem:80}, {id:"b",rem:60}]}}];
  const raw = model([account("b",40), {...account("a",40),quotaWeight:0.5}], {history});
  assert.equal(raw.recordedAll[0].rem, 100);
  assert.equal(raw.burn.rate, 10);
  assert.equal(asPoolPercentages(raw).recordedAll[0].accounts.a, 80);
});

test("a full refill cannot hide a drop on the smaller plan", () => {
  const history = [{ts: now - hour / 2, claude: {capacity: 200, remaining: 60,
    accounts: [{id:"max",rem:60}, {id:"ultra",rem:0}]}}];
  const raw = model([account("ultra",0), {...account("max",50),quotaWeight:0.5}], {history});
  assert.equal(raw.burn.rate, 10);
  assert.equal(raw.drain.peakBar.rate, 10);
});

test("sleep cannot masquerade as measured idle time or dilute valid observations", () => {
  const options = { burnWindowHours: 3, history: [sample(3, 85, 100)] };
  const gap = model([account("a", 80)], options);
  assert.notEqual(gap.burn.source, "recorded");
  assert.ok(gap.burn.rate > 0);
  assert.ok(gap.projection.poolEmptyAt > now);
  options.history.push(sample(0.5, 25, 100));
  const after = model([account("a", 80)], options);
  assert.equal(after.burn.rate, 10);
  assert.equal(after.burn.source, "history");
  const idle = model([account("a", 75)], options);
  assert.equal(idle.burn.rate, 0);
});

test("weight swaps cannot invent consumption or hide a third account's drop", () => {
  const point = { ts: now - hour, claude: { capacity: 250, accounts: [
    { id: "a", rem: 80, weight: 1 }, { id: "b", rem: 80, weight: 0.5 },
    { id: "c", rem: 70, weight: 1 },
  ] } };
  const rows = [{ ...account("a", 20), quotaWeight: 0.5 }, account("b", 20), account("c", 30)];
  assert.equal(model(rows, { history: [point] }).burn.rate, 0);
  rows[2] = account("c", 40);
  const result = model(rows, { history: [point] });
  assert.equal(result.burn.rate, 10);
  assert.equal(result.drain.peakBar.rate, 10);
});
