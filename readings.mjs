import { readStatus } from "./claude-status.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseQuota, readCodexUsage } from "./codex.mjs";

export const providers = ["claude", "codex", "antigravity", "grok"];
const execute = promisify(execFile);
const pct = n => Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
const inverse = n => pct(n) == null ? null : 100 - n;

function reset(value, now) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return Date.parse(value) > now ? new Date(value).toISOString() : null;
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

// Validate the whole configuration before starting any CLI. Only aliases leave this module.
export async function collect(config, now, read = probe, status = readStatus) {
  const rows = config?.accounts;
  if (!Array.isArray(rows) || !rows.length || rows.length > 24) throw Error("Expected 1 to 24 accounts");
  const keys = new Set();
  for (const row of rows) {
    const { provider, id, source = "snapshot", weight = 1 } = row ?? {};
    if (!providers.includes(provider) || typeof id !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,31}$/.test(id) || Object.hasOwn(Object.prototype, id) ||
        !Number.isFinite(weight) || weight < 0.01 || weight > 100 ||
        !(source === "snapshot" || (source === "statusline" && provider === "claude") || (source === "cli" && ["codex", "grok"].includes(provider)))) {
      throw Error("Invalid provider, alias, weight or source");
    }
    const key = provider + "/" + id;
    if (keys.has(key) || (source === "cli" && keys.has(provider))) throw Error("Duplicate alias or CLI");
    keys.add(key);
    if (source === "cli") keys.add(provider);
  }
  return Promise.all(rows.map(async row => {
    const { provider, id, source = "snapshot", weight = 1 } = row;
    const result = { provider, id, source, quotaWeight: weight };
    if (provider === "antigravity") {
      for (const family of ["gemini", "claude"]) {
        const r = snapshot(row[family], now);
        result[family + "RemainingPct"] = inverse(r.seven_day_pct);
        result[family + "5hRemainingPct"] = inverse(r.five_hour_pct);
        result[family + "ResetAt"] = r.seven_day_reset;
      }
      return result;
    }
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
        id: a.id, measuredAt: a.measuredAt, weight: a.quotaWeight, rem: family ? a[family + "RemainingPct"] : inverse(a.seven_day_pct),
      })).filter(a => a.rem != null);
      return { capacity: rows.reduce((n, a) => n + 100 * a.weight, 0), accounts: rows };
    }
    point[provider] = provider === "antigravity" ? { gemini: slice("gemini"), claude: slice("claude") } : slice();
  }
  return point;
}
