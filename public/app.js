import { asPoolPercentages, buildPoolModel, fmtDateRange, fmtDayTime, fmtDuration,
  fmtPct, fmtRate, fmtMonthDay, mountQuotaChart } from "./charts.js";
import { overview } from "./source.js";
import { ICONS } from "./icons.js";

import { names, monthly, balance, refill, initialFamily } from "./providers.js";
import { workspace } from "./workspace.js";

const $ = id => document.getElementById(id);
const day = 86400000;
const compact = matchMedia("(max-width: 670px)");
const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const pct = n => Number.isFinite(n) ? fmtPct(n) : "—";
const left = n => Number.isFinite(n) ? 100 - n : null;
const stat = (name, value) => `<div><small>${name}</small><strong>${value}</strong></div>`;
const setting = key => { try { return localStorage.getItem(key); } catch { return null; } };
function save(key, value) { try { localStorage.setItem(key, value); } catch {} }
let scale = setting("scale") === "pool" ? "pool" : "base";
let selected = setting("provider"), mode = "remaining", family = null, overlay = false;
let data, dispose, pace = 1;
document.documentElement.dataset.theme = setting("theme") === "light" ? "light" : "dark";

function card({ key, accounts, model }) {
  const { capacity, totalRemaining, projection, activeCount } = model;
  const reset = projection.nextReset?.resetMs;
  const valid = capacity > 0;
  const count = accounts.length;
  const caption = activeCount < count ? `${activeCount} of ${count} reporting` :
    reset ? "Reset in " + fmtDuration(reset - data.now) : "Reset unknown";
  return `<button class="provider" style="--accent:var(--${key})" data-provider="${key}" aria-pressed="${key === selected}">
    <span class="row">${ICONS[key]} ${names[key]}<small class="push">${count} ${count === 1 ? "account" : "accounts"}</small></span>
    <span class="amount">${valid ? pct(totalRemaining) : "—"}<small>${valid ? " / " + pct(capacity) : ""}</small></span>
    ${bar(valid ? 100 * totalRemaining / capacity : 0)}
    <small>${valid ? caption : "No reading"}</small>
  </button>`;
}
function bar(value) {
  return `<span class="bar"><i style="width:${Math.min(100, Math.max(0, value))}%"></i></span>`;
}
function meter(value) {
  return `<span class="meter">${Number.isFinite(value) ? bar(value) : ""}${pct(value)}</span>`;
}
function account(a) {
  const ag = a.provider === "antigravity";
  const remaining = balance(a, family);
  const short = ag ? a[family + "5hRemainingPct"] : left(a.five_hour_pct);
  const reset = refill(a, family);
  const label = a.source === "statusline" ? (a.measuredAt ? "Seen " + fmtDayTime(a.measuredAt) : "Waiting")
    : a.source === "cli" ? "CLI" : "JSON";
  return `<div class="account">
    <span>${escape(a.id)} <small>${data.demo ? "" : label}</small></span>
    <span>${pct(100 * a.quotaWeight)}</span>${monthly(a.provider) ? `<span>${reset ? fmtMonthDay(Date.parse(reset)) : "—"}</span>` : meter(short)}${meter(remaining)}
    <span>${reset ? fmtDuration(Date.parse(reset) - data.now) : "—"}</span></div>`;
}
function stats(m) {
  const when = ts => ts - data.now >= 7 * day ? fmtMonthDay(ts) : fmtDayTime(ts);
  const { nextReset, poolEmptyAt } = m.projection;
  const rate = m.burn.source === "recorded" ? "Last 3 hours" : m.burn.source === "history" ? "History average" : "Estimated pace";
  if (mode === "drain") {
    return stat(rate, fmtRate(m.burn.rate)) + stat("24h average", m.drain.avg24h == null ? "—" : fmtRate(m.drain.avg24h))
      + stat("Peak hour", m.drain.peakBar ? fmtRate(m.drain.peakBar.rate) : "—")
      + stat("Projected pace", fmtRate(m.effectiveBurn));
  }
  return stat("Remaining", pct(m.totalRemaining) + " of " + pct(m.capacity))
    + stat(rate, fmtRate(m.burn.rate))
    + stat("Next reset", nextReset ? when(nextReset.resetMs) : "Unknown")
    + stat("Projected empty", poolEmptyAt === data.now ? "Empty now" :
      poolEmptyAt ? when(poolEmptyAt) : monthly(m.provider) ? "Beyond 32 days" : "Beyond 10 days");
}
const shell = workspace({ render, choose: (provider, group) => {
  selected = provider;
  if (group) family = group;
  save("provider", provider);
}});

function render() {
  dispose?.();
  dispose = null;
  if (!shell.show(data)) return;
  const { now, history, accounts, demo } = data;
  family ??= initialFamily(accounts);
  const keys = Object.keys(names).filter(key => accounts.some(a => a.provider === key));
  if (!keys.includes(selected)) selected = keys[0];
  const past = mode === "drain" ? (compact.matches ? 2 : 5) : (compact.matches ? 2 : 5.5);
  const future = mode === "drain" ? 0.75 : monthly(selected) ? 32 : compact.matches ? 3 : 7.5;
  const windowStartMs = now - past * day, windowEndMs = now + future * day;
  const pools = keys.map(key => {
    const rows = accounts.filter(a => a.provider === key);
    const raw = buildPoolModel({ provider: key, accounts: rows, history, nowMs: now,
      windowStartMs, windowEndMs, burnWindowHours: 3, futureMult: pace, agFamily: family });
    return { key, accounts: rows, model: scale === "pool" ? asPoolPercentages(raw) ?? raw : raw };
  });
  const { model, accounts: rows } = pools.find(pool => pool.key === selected);
  $("summary").textContent = `${keys.length} provider${keys.length === 1 ? "" : "s"} · ${accounts.length} account${accounts.length === 1 ? "" : "s"} · ${demo ? "Simulated history" :
    "Sampled " + new Date(now).toLocaleTimeString("en-GB", {hour:"2-digit", minute:"2-digit"})}`;
  $("hint").textContent = scale === "pool" ? "100% = the full reporting pool. Each account shows its own balance."
    : "100% = one reference plan. Account balances use each plan’s own limits.";
  document.querySelectorAll("[data-scale]").forEach(el => el.setAttribute("aria-pressed", el.dataset.scale === scale));
  $("cards").dataset.count = keys.length;
  $("cards").innerHTML = pools.map(card).join("");
  $("details").style.setProperty("--accent", `var(--${selected})`);
  $("details").innerHTML = `<div class="row tools">
    <h2>${ICONS[selected]} ${names[selected]}</h2>
    ${selected === "antigravity" ? '<select aria-label="Model family" id="family"><option value="gemini">Gemini</option><option value="claude">Claude</option></select>' : ""}
    <div class="switch push">
      <button data-mode="remaining" aria-pressed="${mode === "remaining"}">Remaining</button>
      <button data-mode="drain" aria-pressed="${mode === "drain"}">Drain rate</button>
    </div>
    <select id="pace" aria-label="Future usage relative to recent pace"><option value="0.5">Half pace</option><option value="1">Current pace</option><option value="2">Double pace</option></select>
  </div>
  ${model.capacity ? `<div class="stats">${stats(model)}</div><div class="chart-wrap" id="chart"></div>
  <div class="row legend"><span>${mode === "drain" ? "Hourly burn" : "Recorded"}</span>
    <span>Projected</span>${mode === "remaining" && rows.length > 1 ? `<label><input id="overlay" type="checkbox" ${overlay ? "checked" : ""}> Accounts</label>` : ""}
    <small class="push">${fmtDateRange(windowStartMs, windowEndMs)}</small></div>`
  : '<p>Quota unavailable. Check the source, CLI sign-in or Claude Code status line.</p>'}
  <div class="account labels"><span>Account</span><span>Baseline</span><span>${monthly(selected) ? "Reset date" : "5h left"}</span><span>${monthly(selected) ? "Month" : "7d"} left</span><span>Reset in</span></div>
  ${rows.map(account).join("")}`;
  $("pace").value = String(pace);
  if ($("family")) $("family").value = family;
  if (model.capacity) dispose = mountQuotaChart($("chart"), { model, mode, windowStartMs, windowEndMs,
    nowMs: now, showAccounts: overlay, colorVar: "--" + selected, idPrefix: selected, formatAccount: escape });
}

document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.id === "retry") { refresh(); return; }
  if (button.id !== "theme" && !button.closest("#quota")) return;
  const { provider, mode: next, scale: unit } = button.dataset;
  if (provider) { selected = provider; save("provider", provider); }
  if (next) mode = next;
  if (unit) { scale = unit; save("scale", unit); }
  if (button.id === "theme") {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
    save("theme", root.dataset.theme);
  }
  render();
  if (provider || next) document.querySelector(provider ? `[data-provider="${provider}"]` : `[data-mode="${next}"]`)?.focus({preventScroll:true});
});
document.addEventListener("change", ({ target }) => {
  if (!target.closest("#quota")) return;
  if (target.id === "family") family = target.value;
  if (target.id === "pace") pace = Number(target.value);
  if (target.id === "overlay") overlay = target.checked;
  render();
  $(target.id)?.focus({preventScroll:true});
});
compact.addEventListener("change", render);
let timer, deferred = false;
async function refresh() {
  clearTimeout(timer);
  $("retry").disabled = true;
  try {
    const next = await overview();
    const changed = deferred || data?.now !== next.now || location.hash === "#/system";
    data = next;
    deferred = changed && document.activeElement?.id === "filter";
    if (changed && !deferred) render();
  } catch {
    data = null;
    render();
  }
  $("retry").disabled = false;
  if (!data?.demo) timer = setTimeout(refresh, 30_000);
}
refresh();
