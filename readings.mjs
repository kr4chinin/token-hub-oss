import { readStatus } from "./claude-status.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseQuota, readCodexUsage } from "./codex.mjs";

import { providers, validateAccounts, monthly, monthlyBalance, balance } from "./public/providers.js";
export { providers };
const execute = promisify(execFile);
const pct = n => Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
const inverse = n => pct(n) == null ? null : 100 - n;

function reset(value, now) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return Date.parse(value) > now ? new Date(value).toISOString() : null;
}

function incomplete(row, now) {
  return row == null || (row.resetAt != null && !reset(row.resetAt, now)) ||
    pct(row.weeklyRemaining) == null || (row.fiveHourRemaining != null && pct(row.fiveHourRemaining) == null);
}

function snapshot(row, now) {
  const at = reset(row?.resetAt, now);
  const expired = row?.resetAt != null && !at;
  return {
    seven_day_pct: expired ? null : inverse(row?.weeklyRemaining),
    five_hour_pct: expired ? null : inverse(row?.fiveHourRemaining),
    seven_day_reset: at,
  };
}

export function parseGrok(raw, now) {
  const data = JSON.parse(raw);
  if (data?.status !== "ok" || pct(data.usedPercent) == null) return null;
  return snapshot({ weeklyRemaining: 100 - data.usedPercent, resetAt: data.resetsAt }, now);
}

async function probe(provider, now) {
  if (provider === "codex") {
    const result = await readCodexUsage("codex");
    return result && parseQuota(result);
  }
  const { stdout } = await execute("grok", ["usage", "--json"], {
    timeout: 20_000, killSignal: "SIGKILL", maxBuffer: 256 * 1024,
  });
  return parseGrok(stdout, now);
}

// Validate the whole configuration before starting any CLI. Only normalized fields leave this module.
export async function collect(config, now, read = probe, status = readStatus) {
  const rows = config?.accounts;
  validateAccounts(rows);
  return Promise.all(rows.map(async row => {
    const { provider, id, source = "snapshot", weight = 1 } = row;
    const result = { provider, id, source, quotaWeight: weight };
    if (source === "cli" && provider === "codex" && row.weight === undefined) result.autoWeight = true;
    if (monthly(provider)) {
      const at = reset(row.resetAt, now);
      const rem = row.resetAt != null && !at ? null : monthlyBalance(row);
      if (rem == null) result.incomplete = true;
      if (rem != null && row.monthlyRemaining == null) {
        result.budget = row.budget;
        result.spent = row.spent;
      }
      return { ...result, probe_ok: rem != null, monthlyRemaining: rem, monthlyResetAt: at };
    }
    if (provider === "antigravity") {
      const slots = [row.gemini, row.claude].filter(slot => slot != null);
      if (!slots.length || slots.some(slot => incomplete(slot, now))) result.incomplete = true;
      for (const family of ["gemini", "claude"]) {
        const r = snapshot(row[family], now);
        result[family + "RemainingPct"] = inverse(r.seven_day_pct);
        result[family + "5hRemainingPct"] = inverse(r.five_hour_pct);
        result[family + "ResetAt"] = r.seven_day_reset;
      }
      return result;
    }
    if (source === "snapshot" && incomplete(row, now)) result.incomplete = true;
    let r;
    try {
      if (source === "statusline") r = await status(id, now);
      else if (source === "cli") r = await read(provider, now);
      else r = snapshot(row, now);
    }
    catch { r = null; }
    if (source === "statusline" && Number.isSafeInteger(r?.measuredAt)) result.measuredAt = r.measuredAt;
    if (provider === "codex" && source === "cli" && row.weight === undefined &&
        r?.planType?.toLowerCase() === "promax") result.quotaWeight = 2.5;
    const weekly = pct(r?.seven_day_pct), short = pct(r?.five_hour_pct);
    return { ...result, probe_ok: weekly != null || short != null,
      seven_day_pct: weekly, five_hour_pct: short, seven_day_reset: reset(r?.seven_day_reset, now) };
  }));
}

export function sample(accounts, ts) {
  const point = { ts };
  for (const provider of providers) {
    const group = accounts.filter(a => a.provider === provider);
    if (!group.length) continue;
    function slice(family) {
      const rows = group.map(a => ({
        id: a.id, measuredAt: a.measuredAt, weight: a.quotaWeight, rem: balance(a, family),
      })).filter(a => a.rem != null);
      return { capacity: rows.reduce((n, a) => n + 100 * a.weight, 0), accounts: rows };
    }
    point[provider] = provider === "antigravity" ? { gemini: slice("gemini"), claude: slice("claude") } : slice();
  }
  return point;
}
