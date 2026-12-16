export const names = {
  claude: "Claude", codex: "Codex", antigravity: "Antigravity",
  grok: "Grok", copilot: "Copilot", cursor: "Cursor",
};
export const providers = Object.keys(names);
export const monthly = key => key === "cursor" || key === "copilot";
export const sources = key => key === "claude" ? ["statusline", "snapshot"]
  : ["codex", "grok"].includes(key) ? ["cli", "snapshot"] : ["snapshot"];
export const sourceName = { statusline: "Status line", cli: "Local CLI", snapshot: "JSON snapshot" };
export const validPct = n => Number.isFinite(n) && n >= 0 && n <= 100;

export function validateAccounts(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 24) throw Error("Use 1 to 24 accounts.");
  const keys = new Set();
  for (const row of rows) {
    const { provider, id, source = "snapshot", weight = 1 } = row ?? {};
    if (!providers.includes(provider) || !sources(provider).includes(source)) throw Error("Unsupported provider or source.");
    if (typeof id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,31}$/.test(id) ||
        Object.hasOwn(Object.prototype, id)) throw Error("Use a short alias starting with a letter or digit.");
    if (!Number.isFinite(weight) || weight < 0.01 || weight > 100) throw Error("Weight must be between 0.01 and 100.");
    const key = provider + "/" + id;
    if (keys.has(key)) throw Error("Choose a unique alias within this provider.");
    if (source === "cli" && keys.has(provider)) throw Error("Only one local CLI per provider is available.");
    keys.add(key);
    if (source === "cli") keys.add(provider);
  }
}

// Budget and spend must use the same unit. Overage exhausts the included budget.
export function monthlyBalance(row) {
  if (row.monthlyRemaining != null) {
    if (row.budget != null || row.spent != null) return null;
    return validPct(row.monthlyRemaining) ? row.monthlyRemaining : null;
  }
  if (!Number.isFinite(row.budget) || row.budget <= 0 || !Number.isFinite(row.spent) || row.spent < 0) return null;
  return Math.max(0, (row.budget - row.spent) / row.budget * 100);
}

export function balance(row, family = "gemini") {
  if (row.provider === "antigravity") return row[family + "RemainingPct"];
  if (monthly(row.provider)) return row.monthlyRemaining;
  return Number.isFinite(row.seven_day_pct) ? 100 - row.seven_day_pct : null;
}

export function refill(row, family = "gemini") {
  if (row.provider === "antigravity") return row[family + "ResetAt"];
  return monthly(row.provider) ? row.monthlyResetAt : row.seven_day_reset;
}

export function initialFamily(rows) {
  const ag = rows.filter(a => a.provider === "antigravity");
  const has = f => ag.some(a => Number.isFinite(balance(a, f)));
  return has("claude") && !has("gemini") ? "claude" : "gemini";
}

export function configRow(row) {
  const { provider, id, source, quotaWeight } = row;
  const out = { provider, id, source };
  if (!row.autoWeight) out.weight = quotaWeight;
  if (source !== "snapshot") return out;
  // This marker stays inside the editor. A fresh form submission replaces it.
  if (row.incomplete) out.incomplete = true;
  const put = (target, key, value) => { if (value != null) target[key] = typeof value === "number" ? Number(value.toFixed(10)) : value; };
  if (monthly(provider)) {
    if (row.budget != null) Object.assign(out, { budget: row.budget, spent: row.spent });
    else put(out, "monthlyRemaining", row.monthlyRemaining);
    put(out, "resetAt", row.monthlyResetAt);
  } else if (provider === "antigravity") {
    for (const family of ["gemini", "claude"]) {
      const slot = {};
      put(slot, "weeklyRemaining", balance(row, family));
      put(slot, "fiveHourRemaining", row[family + "5hRemainingPct"]);
      put(slot, "resetAt", refill(row, family));
      if (Object.keys(slot).length) out[family] = slot;
    }
  } else {
    put(out, "weeklyRemaining", balance(row));
    if (Number.isFinite(row.five_hour_pct)) put(out, "fiveHourRemaining", 100 - row.five_hour_pct);
    put(out, "resetAt", refill(row));
  }
  return out;
}
