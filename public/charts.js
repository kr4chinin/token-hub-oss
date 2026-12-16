import { monthly, balance, refill } from "./providers.js";
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const GAP_BREAK_MS = 16 * 60 * 1000;

export function fmtPct(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const n = Math.max(0, v);
  if (n === 0) return "0%";
  if (n < 0.1) return "<0.1%";
  if (n >= 10) return `${Math.round(n)}%`;
  return `${n.toFixed(1)}%`;
}

export function fmtRate(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "0.0%/h";
  if (v > 0 && v < 0.05) return "<0.1%/h";
  return `${Math.max(0, v).toFixed(1)}%/h`;
}

export function fmtDayShort(ms) {
  const d = new Date(ms);
  const wd = d.toLocaleDateString("en-US", { weekday: "short" });
  return `${wd} ${d.getDate()}`;
}

export function fmtDateRange(startMs, endMs) {
  const opts = { month: "short", day: "numeric" };
  return `${new Date(startMs).toLocaleDateString("en-US", opts)} – ${new Date(endMs).toLocaleDateString("en-US", opts)}`;
}

export function fmtDayTime(ms) {
  const d = new Date(ms);
  const wd = d.toLocaleDateString("en-US", { weekday: "short" });
  const tm = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  return `${wd} ${tm}`;
}

export function fmtMonthDay(ms) {
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "now";
  const totalMin = Math.max(1, Math.round(ms / 60_000));
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return hours ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}

export function getWindowBounds(nowMs, offsetDays = 0, isMobile = false) {
  const shift = offsetDays * DAY_MS;
  if (isMobile) {
    return { startMs: nowMs - 1 * DAY_MS + shift, endMs: nowMs + 6 * DAY_MS + shift };
  }
  return { startMs: nowMs - 3.5 * DAY_MS + shift, endMs: nowMs + 10.5 * DAY_MS + shift };
}

function niceCeil(val) {
  const v = Math.max(1, val);
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const frac = v / exp;
  let nice = 10;
  if (frac <= 1) nice = 1;
  else if (frac <= 2) nice = 2;
  else if (frac <= 5) nice = 5;
  return nice * exp;
}

/**
 * Extract recorded points for a provider pool from history snapshots.
 * Each point has weighted totals and contributions, plus original percentages.
 */
export function extractHistorySeries(history, provider, agFamily = "claude", accounts = []) {
  const pts = [];
  // Older rows lack weights. Anchor them to the first known plan, not a later change.
  const plans = new Map();
  for (const h of history || []) {
    for (const a of h?.[provider]?.accounts || []) {
      if (a?.weight > 0 && !plans.has(a.id)) plans.set(a.id, a);
    }
  }
  for (const a of accounts) {
    if (!plans.has(a.id)) plans.set(a.id, { weight: a.quotaWeight, reset: a.seven_day_reset });
  }
  for (const h of history || []) {
    if (!h || typeof h.ts !== "number") continue;
    let slice = null;
    if (provider === "antigravity") {
      if (h.antigravity && typeof h.antigravity === "object") {
        slice = h.antigravity[agFamily] || (typeof h.antigravity.remaining === "number" ? h.antigravity : null);
      }
    } else {
      slice = h[provider] || null;
    }
    if (!slice || !slice.capacity || slice.capacity <= 0) continue;
    const rows = slice.accounts || [];
    // A status-line cache may be read repeatedly while Claude Code is idle.
    // Duplicating its last reading would turn missing observations into idle time.
    if (rows.length && rows.every(a => Number.isFinite(a.measuredAt) && a.measuredAt < h.ts - 300_000)) continue;
    const acctMap = Object.create(null), weights = Object.create(null), accountPct = Object.create(null);
    let cap = 0, rem = 0;
    for (const a of rows) {
      if (!a || !Number.isFinite(a.rem)) continue;
      const plan = plans.get(a.id);
      // Never inflate the previous Codex week when an upgrade started a new cycle.
      const legacy = provider === "codex" && !(h.ts >= Date.parse(plan?.reset) - WEEK_MS) ? 1 : plan?.weight;
      const weight = a.weight ?? legacy ?? 1;
      cap += 100 * weight;
      rem += a.rem * weight;
      if (a.id != null) {
        acctMap[a.id] = a.rem * weight;
        accountPct[a.id] = a.rem;
        weights[a.id] = weight;
      }
    }
    if (!rows.length) {
      cap = slice.capacity;
      rem = slice.remaining;
    }
    if (cap > 0 && Number.isFinite(rem)) pts.push({ ts: h.ts, rem, cap, accounts: acctMap, weights, accountPct });
  }
  pts.sort((a, b) => a.ts - b.ts);
  return pts;
}

// A pause in sampling is unknown time. Count only the duration we measured.
// Compare matching plans per alias even when the total capacity stays constant.
function measuredRate(points) {
  let drops = 0, duration = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1], next = points[i];
    const elapsed = next.ts - prev.ts;
    if (elapsed <= 0 || elapsed > GAP_BREAK_MS * 4) continue;
    const keys = Object.keys(prev.accounts);
    if (!keys.length || !Object.keys(next.accounts).length) {
      if (prev.cap !== next.cap) continue;
      drops += Math.max(0, prev.rem - next.rem);
    } else {
      for (const id of keys) {
        if (!Object.hasOwn(next.accounts, id) || prev.weights[id] !== next.weights[id]) continue;
        drops += Math.max(0, prev.accounts[id] - next.accounts[id]);
      }
    }
    duration += elapsed;
  }
  return { duration, rate: duration ? drops / (duration / HOUR_MS) : 0 };
}

function computeBurnRate(recordedPts, activeAccounts, nowMs, burnWindowHours) {
  const winMs = burnWindowHours * HOUR_MS;
  const winPts = recordedPts.filter(p => p.ts >= nowMs - winMs && p.ts <= nowMs + 60_000);
  const recent = measuredRate(winPts);
  const label = `Burn, last ${burnWindowHours}h`;
  if (recent.duration >= winMs * 0.5) {
    return { rate: recent.rate, source: "recorded", label, suffix: "" };
  }
  const full = measuredRate(recordedPts);
  if (full.duration >= 30 * 60_000) {
    return { rate: full.rate, source: "history", label, suffix: "hist avg" };
  }

  // Estimate pace from the elapsed portion of the current billing period.
  let avgRate = 0;
  for (const a of activeAccounts) {
    if (a.rem === null || a.rem === undefined) continue;
    const used = Math.max(0, a.cap - a.rem);
    const durationH = a.monthly ? (a.resetMs ? (a.resetMs - shiftMonth(a.resetMs, -1)) / HOUR_MS : 720) : 168;
    let elapsedH = durationH / 2;
    if (a.resetMs && a.resetMs > nowMs) {
      const remTimeH = (a.resetMs - nowMs) / HOUR_MS;
      if (remTimeH <= durationH) elapsedH = Math.max(1, durationH - remTimeH);
    }
    avgRate += used / elapsedH;
  }
  const cycle = activeAccounts.some(a => a.monthly) ? "month" : "7d";
  return { rate: avgRate, source: cycle + "-avg", label, suffix: cycle + " avg" };
}

function shiftMonth(ms, delta, day = new Date(ms).getUTCDate()) {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + delta, 1);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.getTime();
}

/**
 * Event-driven soonest-reset-first sawtooth simulation from `nowMs` to `simEndMs`.
 */
function simulateProjection(activeAccounts, nowMs, simEndMs, ratePerHour) {
  const acc = activeAccounts
    .filter((a) => a.rem !== null && a.rem !== undefined)
    .map((a) => ({
      id: a.id,
      cap: a.cap,
      monthly: a.monthly,
      anchorDay: a.monthly && a.resetMs ? new Date(a.resetMs).getUTCDate() : undefined,
      rem: Math.max(0, Math.min(a.cap, a.rem)),
      resetMs: a.resetMs && a.resetMs > nowMs ? a.resetMs : Infinity,
      fiveHourRem: a.fiveHourRem,
      fiveHourResetMs: a.fiveHourResetMs,
    }));

  const sumRem = () => acc.reduce((s, x) => s + x.rem, 0);
  const snapAccounts = () => {
    const out = {};
    for (const x of acc) out[x.id] = Math.round(x.rem * 10) / 10;
    return out;
  };

  const pts = [{ ts: nowMs, rem: sumRem(), accounts: snapAccounts() }];
  const labels = [];
  const empties = [];
  let inOutage = sumRem() <= 0.05;
  let poolEmptyAt = inOutage ? nowMs : null;

  // Capture the first actual depletion in the same forecast as the chart.
  // Dividing the balance by the burn rate alone misses intervening resets.
  let firstEmpty = null;

  // Next reset event
  let nextReset = null;
  if (acc.some(a => Number.isFinite(a.resetMs))) {
    const sortedReset = [...acc].sort((a, b) => a.resetMs - b.resetMs);
    const soonest = sortedReset[0];
    // Estimate delta at reset (accounting for drain before that reset if single or burning)
    nextReset = {
      resetMs: soonest.resetMs,
      delta: Math.max(0, soonest.cap - soonest.rem),
      id: soonest.id,
    };
  }

  let t = nowMs;
  let guard = 0;
  const ratePerMs = ratePerHour / HOUR_MS;

  while (t < simEndMs && guard < 200 && acc.length > 0) {
    guard++;
    const live = acc.filter((x) => x.rem > 0.001).sort((a, b) => a.resetMs - b.resetMs);
    const nextResetMs = Math.min(...acc.map((x) => x.resetMs));

    if (live.length > 0 && ratePerMs > 0) {
      const target = live[0];
      const tEmpty = t + target.rem / ratePerMs;
      const tNext = Math.min(nextResetMs, tEmpty, simEndMs);
      if (!firstEmpty && tNext === tEmpty && tEmpty < nextResetMs) {
        firstEmpty = { id: target.id, ms: tEmpty - nowMs };
      }
      const dt = Math.max(0, tNext - t);
      target.rem = Math.max(0, target.rem - ratePerMs * dt);
      t = tNext;
      const total = sumRem();
      pts.push({ ts: t, rem: total, accounts: snapAccounts() });
      if (total <= 0.05 && !inOutage) {
        empties.push(t);
        if (poolEmptyAt === null) poolEmptyAt = t;
        inOutage = true;
      }
    } else {
      const tNext = Math.min(nextResetMs, simEndMs);
      t = tNext;
      pts.push({ ts: t, rem: sumRem(), accounts: snapAccounts() });
    }

    // Apply all resets occurring at t
    let totalDelta = 0;
    let didReset = false;
    for (const a of acc) {
      if (a.resetMs <= t + 500) {
        const d = Math.max(0, a.cap - a.rem);
        totalDelta += d;
        a.rem = a.cap;
        a.resetMs = a.monthly ? shiftMonth(a.resetMs, 1, a.anchorDay) : a.resetMs + WEEK_MS;
        inOutage = false;
        didReset = true;
      }
    }
    if (didReset) {
      const after = sumRem();
      pts.push({ ts: t, rem: after, accounts: snapAccounts(), resetDelta: totalDelta });
      if (totalDelta >= 1) {
        labels.push({ ts: t, rem: after, delta: totalDelta });
      }
      // Refine nextReset delta using exact simulated jump at first reset
      if (nextReset && Math.abs(t - nextReset.resetMs) < 2000) {
        nextReset.delta = totalDelta;
      }
    }
  }

  return { pts, labels, empties, poolEmptyAt, firstEmpty, nextReset };
}

/**
 * Compute hourly drain-rate bars + rolling average for Drain rate mode.
 */
function computeDrainSeries(recordedPts, startMs, nowMs, burnWindowHours) {
  const bars = [];
  const firstHour = Math.floor(startMs / HOUR_MS) * HOUR_MS;
  const lastHour = Math.floor(nowMs / HOUR_MS) * HOUR_MS;

  for (let h = firstHour; h <= lastHour; h += HOUR_MS) {
    const hEnd = Math.min(h + HOUR_MS, nowMs);
    const slice = recordedPts.filter((p) => p.ts >= h && p.ts <= hEnd);
    if (slice.length < 2) continue;
    const { duration, rate } = measuredRate(slice);
    if (duration < 5 * 60_000) continue;
    bars.push({ ts: h, midTs: h + HOUR_MS / 2, rate });
  }

  // Rolling average over burnWindowHours
  const avgPts = bars.map((b) => {
    const wStart = b.ts - (burnWindowHours - 1) * HOUR_MS;
    const grp = bars.filter((x) => x.ts >= wStart && x.ts <= b.ts);
    const mean = grp.reduce((s, x) => s + x.rate, 0) / Math.max(1, grp.length);
    return { ts: b.midTs, rate: mean };
  });

  const peakBar = bars.length ? bars.reduce((best, b) => (b.rate > best.rate ? b : best), bars[0]) : null;
  const dayStart = nowMs - DAY_MS;
  const dayBars = bars.filter((b) => b.ts >= dayStart);
  const avg24h = dayBars.length ? dayBars.reduce((s, b) => s + b.rate, 0) / dayBars.length : null;

  return { bars, avgPts, peakBar, avg24h };
}

/**
 * Full pool analytics model consumed by both card stats header and SVG renderer.
 */
export function buildPoolModel({ provider, accounts, history, nowMs, windowStartMs, windowEndMs, burnWindowHours, futureMult, agFamily = "claude" }) {
  const active = accounts
    .filter((a) => !a.disabled && !a.banned && !a.forbidden)
    .map((a) => {
      if (provider === "antigravity") {
        const rem = agFamily === "gemini" ? a.gemini7dRemainingPct ?? a.geminiRemainingPct : a.claude7dRemainingPct ?? a.claudeRemainingPct;
        const resetIso = agFamily === "gemini" ? a.geminiResetAt : a.claudeResetAt;
        const fhRem = agFamily === "gemini" ? a.gemini5hRemainingPct : a.claude5hRemainingPct;
        return {
          id: a.id,
          weight: a.quotaWeight ?? 1,
          rem: typeof rem === "number" ? Math.max(0, Math.min(100, rem)) : null,
          resetMs: resetIso ? Date.parse(resetIso) : null,
          fiveHourRem: typeof fhRem === "number" ? fhRem : null,
          fiveHourResetMs: null,
        };
      }
      if (monthly(provider)) return {
        id: a.id, monthly: true, weight: a.quotaWeight ?? 1, rem: balance(a),
        resetMs: refill(a) ? Date.parse(refill(a)) : null,
      };
      const used = a.probe_ok ? a.seven_day_pct : null;
      const fhUsed = a.probe_ok ? a.five_hour_pct : null;
      return {
        id: a.id,
        rem: used !== null && used !== undefined ? Math.max(0, Math.min(100, 100 - Number(used))) : null,
        resetMs: a.seven_day_reset ? Date.parse(a.seven_day_reset) : null,
        weight: a.quotaWeight ?? 1,
        fiveHourRem: fhUsed !== null && fhUsed !== undefined ? Math.max(0, Math.min(100, 100 - Number(fhUsed))) : null,
        fiveHourResetMs: a.five_hour_reset ? Date.parse(a.five_hour_reset) : null,
      };
    });

  const validActive = active.filter((a) => Number.isFinite(a.rem))
    .map((a) => ({ ...a, rem: a.rem * (a.weight ?? 1), cap: 100 * (a.weight ?? 1) }));
  const capacity = validActive.reduce((sum, a) => sum + a.cap, 0);
  const totalRemaining = validActive.reduce((s, a) => s + a.rem, 0);
  const exhaustedCount = validActive.filter((a) => a.rem === 0).length;

  const rawHist = extractHistorySeries(history, provider, agFamily, accounts);
  const liveWeights = Object.fromEntries(validActive.map(a => [a.id, a.weight ?? 1]));
  const liveAccountsMap = {};
  for (const a of validActive) liveAccountsMap[a.id] = Math.round(a.rem * 10) / 10;

  // Always include live `now` point so the recorded curve reaches Now cleanly
  const recordedAll = [...rawHist];
  const stale = accounts.length && accounts.every(a => Number.isFinite(a.measuredAt) && a.measuredAt < nowMs - 300_000);
  if (validActive.length > 0 && !stale) {
    const last = recordedAll[recordedAll.length - 1];
    if (!last || last.cap !== capacity || nowMs - last.ts > 30_000) {
      recordedAll.push({ ts: nowMs, rem: Math.round(totalRemaining * 10) / 10, cap: capacity, accounts: liveAccountsMap, weights: liveWeights, isSyntheticNow: true });
    }
  }

  const burn = computeBurnRate(recordedAll, validActive, nowMs, burnWindowHours);
  const effectiveBurn = burn.rate * futureMult;
  const simEndMs = Math.max(windowEndMs, nowMs + (monthly(provider) ? 32 : 10.5) * DAY_MS);
  const projection = simulateProjection(validActive, nowMs, simEndMs, effectiveBurn);
  const drain = computeDrainSeries(recordedAll, windowStartMs, nowMs, burnWindowHours);

  // Also compute 1h burn for Drain mode stat
  const burn1h = computeBurnRate(recordedAll, validActive, nowMs, 1);

  return {
    provider,
    capacity,
    totalRemaining,
    exhaustedCount,
    activeCount: validActive.length,
    activeAccounts: validActive,
    rawHistoryCount: rawHist.length,
    firstRecordedTs: rawHist.length ? rawHist[0].ts : null,
    recordedAll,
    burn,
    burn1h,
    effectiveBurn,
    projection,
    drain,
  };
}

// The simulation works in baseline points (100 per $200 plan). Scale only the
// presentation. Each recorded sample uses the capacity it had at that time.
export function asPoolPercentages(model) {
  if (!model.capacity) return null;
  const scale = (n) => n == null ? null : n * 100 / model.capacity;
  const rate = (entry) => entry && ({ ...entry, rate: scale(entry.rate) });
  const projection = model.projection;
  const drain = model.drain;
  const weights = new Map(model.activeAccounts.map((a) => [a.id, a.cap / 100]));
  const native = (p) => p.accountPct ?? Object.fromEntries(Object.entries(p.accounts)
    .map(([id, rem]) => [id, rem / (weights.get(id) ?? 1)]));
  return {
    ...model,
    capacity: 100,
    percent: true,
    totalRemaining: scale(model.totalRemaining),
    recordedAll: model.recordedAll.map((p) => ({ ...p, accounts: native(p), rem: p.rem * 100 / p.cap })),
    burn: rate(model.burn),
    burn1h: rate(model.burn1h),
    effectiveBurn: scale(model.effectiveBurn),
    projection: {
      ...projection,
      pts: projection.pts.map((p) => ({ ...p, accounts: native(p), rem: scale(p.rem), resetDelta: scale(p.resetDelta) })),
      labels: projection.labels.map((j) => ({ ...j, rem: scale(j.rem), delta: scale(j.delta) })),
      nextReset: projection.nextReset && { ...projection.nextReset, delta: scale(projection.nextReset.delta) },
    },
    drain: {
      bars: drain.bars.map(rate),
      avgPts: drain.avgPts.map(rate),
      peakBar: rate(drain.peakBar),
      avg24h: scale(drain.avg24h),
    },
  };
}

function elSvg(tag, attrs = {}, text = null) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  if (text !== null) el.textContent = text;
  return el;
}

function getCssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function shadeColor(hex, factor) {
  const m = hex.replace("#", "").match(/.{2}/g);
  if (!m) return hex;
  const rgb = m.map((c) => Math.max(0, Math.min(255, Math.round(parseInt(c, 16) * factor))));
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

/**
 * Render pixel-exact SVG chart inside `container` with ResizeObserver + interactive crosshair.
 */
export function mountQuotaChart(container, cfg) {
  const {
    model,
    mode,
    windowStartMs,
    windowEndMs,
    nowMs,
    showAccounts,
    colorVar,
    idPrefix,
    onCrosshairUpdate,
    formatAccount,
  } = cfg;

  container.innerHTML = "";
  const svg = elSvg("svg", {
    class: "chart-svg",
    tabindex: "0",
    role: "img",
    "aria-label": `${model.provider} quota ${mode} chart`,
  });
  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  tooltip.hidden = true;
  container.appendChild(svg);
  container.appendChild(tooltip);

  let scrubTs = null;

  const draw = () => {
    const rect = container.getBoundingClientRect();
    const W = Math.max(220, Math.round(rect.width || 720));
    const isNarrow = W < 540;
    const H = isNarrow ? 196 : Math.round(Math.min(270, Math.max(218, W * 0.225)));
    const pad = { top: 28, right: 16, bottom: 28, left: mode === "drain" ? 62 : 56 };
    const plotW = Math.max(100, W - pad.left - pad.right);
    const plotH = Math.max(80, H - pad.top - pad.bottom);

    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.style.height = `${H}px`;
    svg.innerHTML = "";

    const strokeColor = getCssVar(colorVar) || "#F0886A";
    const line1 = getCssVar("--line-1") || "#1c1c1f";
    const line3 = getCssVar("--line-3") || "#3f3f46";
    const surface1 = getCssVar("--surface-1") || "#111113";
    const ink1 = getCssVar("--ink-1") || "#fafafa";
    const ink2 = getCssVar("--ink-2") || "#a1a1aa";
    const ink4 = getCssVar("--ink-3") || "#71717a";

    const xOf = (ts) => pad.left + ((ts - windowStartMs) / (windowEndMs - windowStartMs)) * plotW;
    const tsOf = (x) => windowStartMs + ((x - pad.left) / plotW) * (windowEndMs - windowStartMs);

    const defs = elSvg("defs");
    const clipId = `${idPrefix}-clip`;
    const clip = elSvg("clipPath", { id: clipId });
    clip.appendChild(elSvg("rect", { x: pad.left, y: 0, width: plotW, height: H - pad.bottom + 4 }));
    defs.appendChild(clip);

    // Recorded gradient
    const recGradId = `${idPrefix}-rec-grad`;
    const recGrad = elSvg("linearGradient", { id: recGradId, x1: "0", y1: "0", x2: "0", y2: "1" });
    recGrad.appendChild(elSvg("stop", { offset: "0%", "stop-color": strokeColor, "stop-opacity": "0.35" }));
    recGrad.appendChild(elSvg("stop", { offset: "100%", "stop-color": strokeColor, "stop-opacity": "0.02" }));
    defs.appendChild(recGrad);

    // Projected gradient
    const projGradId = `${idPrefix}-proj-grad`;
    const projGrad = elSvg("linearGradient", { id: projGradId, x1: "0", y1: "0", x2: "0", y2: "1" });
    projGrad.appendChild(elSvg("stop", { offset: "0%", "stop-color": strokeColor, "stop-opacity": "0.16" }));
    projGrad.appendChild(elSvg("stop", { offset: "100%", "stop-color": strokeColor, "stop-opacity": "0" }));
    defs.appendChild(projGrad);
    svg.appendChild(defs);

    const isDrain = mode === "drain";
    const yMax = isDrain
      ? niceCeil(Math.max(1.2 * (model.drain.peakBar?.rate || 0), model.effectiveBurn * 1.25, 2))
      : model.percent ? 100 : Math.max(model.capacity, ...model.recordedAll
        .filter((p) => p.ts >= windowStartMs && p.ts <= windowEndMs).map((p) => p.cap));
    const yOf = (val) => pad.top + (1 - Math.max(0, Math.min(yMax, val)) / yMax) * plotH;

    // 1. Grid group (always below curves so 0% curve sits cleanly on top)
    const gGrid = elSvg("g", { class: "g-grid" });

    // Horizontal gridlines
    const step = yMax <= 100 ? 25 : yMax <= 250 ? 50 : niceCeil(yMax / 5);
    const yTicks = isDrain || isNarrow ? [0, yMax / 2, yMax]
      : [...Array.from({ length: Math.max(1, Math.floor(yMax / step)) }, (_, i) => i * step), yMax];
    for (const v of yTicks) {
      const y = Math.round(yOf(v)) + 0.5;
      gGrid.appendChild(elSvg("line", { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: line1, "stroke-width": 1 }));
      const label = isDrain ? fmtRate(v) : fmtPct(v);
      gGrid.appendChild(
        elSvg(
          "text",
          {
            x: pad.left - 7,
            y: y + 4,
            "text-anchor": "end",
            fill: ink4,
            "font-size": "11",
            "font-family": "var(--font-sans)",
            class: "tnum",
          },
          label
        )
      );
    }

    // Midnight vertical ticks & day labels
    const firstMidnight = new Date(windowStartMs);
    firstMidnight.setHours(0, 0, 0, 0);

    const pointTime = ts => Math.abs(ts - nowMs) >= WEEK_MS ? fmtMonthDay(ts) : fmtDayTime(ts);
    const dayPx = (DAY_MS / (windowEndMs - windowStartMs)) * plotW;
    const stepDays = Math.max(1, Math.ceil(52 / dayPx));
    let dayIdx = 0;

    for (let d = firstMidnight.getTime(); d <= windowEndMs + DAY_MS; d += DAY_MS) {
      if (d >= windowStartMs && d <= windowEndMs) {
        const x = Math.round(xOf(d)) + 0.5;
        gGrid.appendChild(
          elSvg("line", { x1: x, y1: pad.top, x2: x, y2: pad.top + plotH, stroke: line1, "stroke-width": 1, opacity: "0.6" })
        );
      }
      const centerTs = d + DAY_MS / 2;
      if (xOf(centerTs) >= pad.left + 10 && xOf(centerTs) <= W - 20 && dayIdx % stepDays === 0) {
        gGrid.appendChild(
          elSvg(
            "text",
            {
              x: xOf(centerTs),
              y: H - 8,
              "text-anchor": "middle",
              fill: ink4,
              "font-size": "11",
              "font-family": "var(--font-sans)",
            },
            monthly(model.provider) ? fmtMonthDay(d) : fmtDayShort(d)
          )
        );
      }
      dayIdx++;
    }
    svg.appendChild(gGrid);

    // 2. Now vertical line + label
    const nowX = xOf(nowMs);
    const nowVisible = nowX >= pad.left && nowX <= W - pad.right;
    if (nowVisible) {
      svg.appendChild(
        elSvg("line", { x1: Math.round(nowX) + 0.5, y1: pad.top, x2: Math.round(nowX) + 0.5, y2: H - 20, stroke: line3, "stroke-width": 1 })
      );
      svg.appendChild(
        elSvg(
          "text",
          {
            x: nowX,
            y: pad.top - 10,
            "text-anchor": "middle",
            fill: ink2,
            "font-size": "11",
            "font-weight": "500",
          },
          "Now"
        )
      );
    }

    // 3. Data group (clipped to plot area)
    const gData = elSvg("g", { "clip-path": `url(#${clipId})` });
    const gLabels = elSvg("g");
    const placedBoxes = [];
    if (nowVisible) {
      placedBoxes.push({ x1: nowX - 24, y1: 0, x2: nowX + 24, y2: pad.top });
    }

    const overlaps = (box) =>
      placedBoxes.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2));

    if (isDrain) {
      // Drain rate mode: hourly bars + rolling average + horizontal projected rate
      const hourPx = Math.max(2, (HOUR_MS / (windowEndMs - windowStartMs)) * plotW);
      const barW = Math.max(1.5, hourPx - 1);
      for (const b of model.drain.bars) {
        if (b.ts + HOUR_MS < windowStartMs || b.ts > windowEndMs) continue;
        const bx = xOf(b.ts);
        const by = yOf(b.rate);
        const bh = Math.max(1, yOf(0) - by);
        gData.appendChild(
          elSvg("rect", {
            x: bx,
            y: by,
            width: barW,
            height: bh,
            rx: 1,
            fill: strokeColor,
            opacity: "0.55",
          })
        );
      }

      if (model.drain.avgPts.length >= 2) {
        const d = model.drain.avgPts
          .map((p, idx) => `${idx === 0 ? "M" : "L"}${xOf(p.ts).toFixed(1)},${yOf(p.rate).toFixed(1)}`)
          .join(" ");
        gData.appendChild(
          elSvg("path", { d, fill: "none", stroke: strokeColor, "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round" })
        );
      }

      // Projected horizontal line from Now to windowEnd
      if (nowMs < windowEndMs) {
        const x1 = Math.max(pad.left, xOf(nowMs));
        const x2 = W - pad.right;
        const y = yOf(model.effectiveBurn);
        gData.appendChild(
          elSvg("line", { x1, y1: y, x2, y2: y, stroke: strokeColor, "stroke-width": 1.5, "stroke-dasharray": "5 4", opacity: "0.9" })
        );
        gLabels.appendChild(
          elSvg(
            "text",
            {
              x: x2 - 4,
              y: Math.max(pad.top + 12, y - 7),
              "text-anchor": "end",
              fill: ink2,
              "font-size": "11",
              "font-weight": "500",
              class: "tnum",
            },
            `Projected ${fmtRate(model.effectiveBurn)}`
          )
        );
      }
    } else {
      // Remaining mode
      const visRecorded = model.recordedAll.filter((p) => p.ts >= windowStartMs - HOUR_MS && p.ts <= Math.min(nowMs + 60_000, windowEndMs));

      // Split into contiguous segments on gaps > 15m, apply step-after on resets > +5%
      const segments = [];
      let seg = [];
      const recordedJumps = [];

      for (const p of visRecorded) {
        if (seg.length > 0) {
          const prev = seg[seg.length - 1];
          if (p.cap !== prev.cap || p.ts - prev.ts > GAP_BREAK_MS) {
            segments.push(seg);
            seg = [p];
            continue;
          }
          const delta = p.rem - prev.rem;
          if (delta > 5) {
            // Step-after vertical jump at p.ts
            seg.push({ ts: p.ts, rem: prev.rem, accounts: prev.accounts, syntheticStep: true });
            recordedJumps.push({ ts: p.ts, rem: p.rem, delta: Math.round(delta) });
          }
        }
        seg.push(p);
      }
      if (seg.length) segments.push(seg);

      // Draw recorded segments (area + line)
      const baseY = yOf(0);
      for (const s of segments) {
        if (s.length >= 2) {
          const lineD = s.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.ts).toFixed(1)},${yOf(p.rem).toFixed(1)}`).join(" ");
          const areaD = `${lineD} L${xOf(s[s.length - 1].ts).toFixed(1)},${baseY.toFixed(1)} L${xOf(s[0].ts).toFixed(1)},${baseY.toFixed(1)} Z`;
          gData.appendChild(elSvg("path", { d: areaD, fill: `url(#${recGradId})` }));
          gData.appendChild(
            elSvg("path", {
              d: lineD,
              fill: "none",
              stroke: strokeColor,
              "stroke-width": 1.85,
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
            })
          );
        }
      }

      // Sparse history cue (0 samples vs 1-11 samples)
      const realRecordedInWin = visRecorded.filter((p) => !p.isSyntheticNow);
      if (realRecordedInWin.length === 0 && nowVisible && nowX - pad.left > 120) {
        gLabels.appendChild(
          elSvg(
            "text",
            {
              x: (pad.left + nowX) / 2,
              y: pad.top + plotH / 2,
              "text-anchor": "middle",
              fill: ink4,
              "font-size": "12",
            },
            "Collecting history"
          )
        );
      } else if (realRecordedInWin.length >= 1 && realRecordedInWin.length <= 11) {
        for (const p of realRecordedInWin) {
          gData.appendChild(elSvg("circle", { cx: xOf(p.ts), cy: yOf(p.rem), r: 2.2, fill: strokeColor }));
        }
      }

      // Draw projected sawtooth (dashed + soft gradient)
      // Keep the point just outside the visible window so a line crossing
      // its boundary is clipped by the SVG instead of disappearing.
      const projPts = model.projection.pts;
      if (projPts.length >= 2) {
        const lineD = projPts.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.ts).toFixed(1)},${yOf(p.rem).toFixed(1)}`).join(" ");
        const areaD = `${lineD} L${xOf(projPts[projPts.length - 1].ts).toFixed(1)},${baseY.toFixed(1)} L${xOf(projPts[0].ts).toFixed(1)},${baseY.toFixed(1)} Z`;
        gData.appendChild(elSvg("path", { d: areaD, fill: `url(#${projGradId})` }));
        gData.appendChild(
          elSvg("path", {
            d: lineD,
            fill: "none",
            stroke: strokeColor,
            "stroke-width": 1.5,
            "stroke-dasharray": "5 4",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            opacity: "0.92",
          })
        );
      }

      // Optional per-account translucent overlay curves when Accounts toggle is ON
      if (showAccounts && model.activeAccounts.length > 0) {
        const shades = [1.0, 0.78, 0.58, 0.42];
        model.activeAccounts.forEach((acct, idx) => {
          const c = shadeColor(strokeColor, shades[idx % shades.length]);
          const pCurve = projPts
            .filter((p) => p.accounts && typeof p.accounts[acct.id] === "number")
            .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.ts).toFixed(1)},${yOf(p.accounts[acct.id]).toFixed(1)}`)
            .join(" ");
          if (pCurve) {
            gData.appendChild(
              elSvg("path", {
                d: pCurve,
                fill: "none",
                stroke: c,
                "stroke-width": 1,
                "stroke-dasharray": "3 3",
                opacity: "0.48",
              })
            );
          }
        });
      }

      // Now dot
      if (nowVisible && model.activeCount > 0) {
        gLabels.appendChild(elSvg("circle", {
          cx: nowX, cy: yOf(model.totalRemaining), r: 9, fill: strokeColor, opacity: 0.18,
        }));
        gLabels.appendChild(
          elSvg("circle", {
            cx: nowX,
            cy: yOf(model.totalRemaining),
            r: 3.5,
            fill: strokeColor,
            stroke: surface1,
            "stroke-width": 2,
          })
        );
      }

      // Place recorded and projected reset labels.
      const allJumps = [...recordedJumps, ...model.projection.labels]
        .filter((j) => j.ts >= windowStartMs && j.ts <= windowEndMs && j.delta >= 1)
        .sort((a, b) => a.ts - b.ts);

      // Two nearby resets are still separate events. Skip colliding labels
      // instead of assigning their combined value to one point.
      for (const j of allJumps) {
        const txt = `+${fmtPct(j.delta)}`;
        const w = txt.length * 6.4 + 6;
        const h = 14;
        const jx = xOf(j.ts);
        const jy = yOf(j.rem);
        const candidates = [
          { x: jx, y: Math.max(pad.top - 16, jy - 8), anchor: "middle" },
          { x: jx, y: Math.max(pad.top - 16, jy - 20), anchor: "middle" },
          { x: jx, y: Math.max(pad.top - 16, jy - 32), anchor: "middle" },
          { x: jx + 6, y: Math.max(pad.top, jy - 4), anchor: "start" },
        ];
        let chosen = null;
        for (const c of candidates) {
          const x1 = c.anchor === "middle" ? c.x - w / 2 : c.x;
          const x2 = x1 + w;
          const box = { x1, y1: c.y - h, x2, y2: c.y };
          if (x1 >= pad.left - 4 && x2 <= W - pad.right + 4 && !overlaps(box)) {
            chosen = { ...c, box };
            break;
          }
        }
        if (!chosen) continue;
        placedBoxes.push(chosen.box);
        gLabels.appendChild(
          elSvg(
            "text",
            {
              x: chosen.x,
              y: chosen.y,
              "text-anchor": chosen.anchor,
              fill: ink2,
              "font-size": "11",
              "font-weight": "500",
              class: "tnum",
            },
            txt
          )
        );
      }

      // Empty open-circle markers (max 2 in window)
      const visEmpties = model.projection.empties.filter((t) => t >= windowStartMs && t <= windowEndMs).slice(0, 2);
      for (const et of visEmpties) {
        const ex = xOf(et);
        const ey = yOf(0);
        gLabels.appendChild(
          elSvg("circle", { cx: ex, cy: ey, r: 4.5, fill: surface1, stroke: ink1, "stroke-width": 1.6 })
        );
        const flipRight = ex - pad.left < 122;
        const label = isNarrow ? "Empty" : `Empty ${pointTime(et)}`;
        const width = label.length * 6.8;
        const x1 = flipRight ? ex + 8 : ex - 8 - width;
        const box = { x1, x2: x1 + width, y1: ey - 23, y2: ey - 5 };
        if (box.x1 < pad.left || box.x2 > W || overlaps(box)) continue;
        placedBoxes.push(box);
        gLabels.appendChild(
          elSvg(
            "text",
            {
              x: flipRight ? ex + 8 : ex - 8,
              y: ey - 9,
              "text-anchor": flipRight ? "start" : "end",
              fill: ink1,
              "font-size": "12",
              "font-weight": "500",
              "paint-order": "stroke",
              stroke: surface1,
              "stroke-width": "4",
              "stroke-linejoin": "round",
              class: "tnum",
            },
            label
          )
        );
      }
    }

    svg.appendChild(gData);
    svg.appendChild(gLabels);

    // 4. Crosshair group + interactive hit rect
    const gHover = elSvg("g", { class: "g-hover", style: "display:none" });
    const hoverLine = elSvg("line", { x1: 0, y1: pad.top, x2: 0, y2: pad.top + plotH, stroke: line3, "stroke-width": 1 });
    const hoverDot = elSvg("circle", { cx: 0, cy: 0, r: 4, fill: strokeColor, stroke: surface1, "stroke-width": 2 });
    gHover.appendChild(hoverLine);
    gHover.appendChild(hoverDot);
    svg.appendChild(gHover);

    const hitRect = elSvg("rect", {
      x: pad.left,
      y: pad.top,
      width: plotW,
      height: plotH,
      fill: "transparent",
      style: "cursor: crosshair",
    });
    svg.appendChild(hitRect);


    const sampleAtTs = (targetTs) => {
      if (isDrain) {
        if (targetTs <= nowMs) {
          const bars = model.drain.bars;
          if (!bars.length) return { ts: targetTs, val: 0, kind: "recorded", accounts: null };
          let best = bars[0];
          for (const b of bars) {
            if (Math.abs(b.midTs - targetTs) < Math.abs(best.midTs - targetTs)) best = b;
          }
          return { ts: best.midTs, val: best.rate, kind: "recorded", accounts: null };
        }
        const snapped = Math.round(targetTs / (15 * 60_000)) * (15 * 60_000);
        return { ts: snapped, val: model.effectiveBurn, kind: "projected", accounts: null };
      }

      if (targetTs <= nowMs) {
        const pts = model.recordedAll;
        if (!pts.length) return { ts: nowMs, val: model.totalRemaining, kind: "recorded", accounts: null };
        let best = pts[0];
        for (const p of pts) {
          if (Math.abs(p.ts - targetTs) < Math.abs(best.ts - targetTs)) best = p;
        }
        return { ts: best.ts, val: best.rem, kind: "recorded", accounts: best.accounts || null };
      }

      // Interpolate along projected polyline (snap to 15-min grid or exact reset vertex)
      const pts = model.projection.pts;
      if (!pts.length) return { ts: targetTs, val: model.totalRemaining, kind: "projected", accounts: null };
      for (const p of pts) {
        if (p.resetDelta && Math.abs(p.ts - targetTs) < 30 * 60_000) {
          return { ts: p.ts, val: p.rem, kind: "projected", resetDelta: p.resetDelta, accounts: p.accounts || null };
        }
      }
      const snapped = Math.max(nowMs, Math.min(windowEndMs, Math.round(targetTs / (15 * 60_000)) * (15 * 60_000)));
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        if (snapped >= a.ts && snapped <= b.ts) {
          const frac = b.ts === a.ts ? 1 : (snapped - a.ts) / (b.ts - a.ts);
          const val = a.rem + (b.rem - a.rem) * frac;
          const accounts = {};
          if (a.accounts && b.accounts) {
            for (const k of Object.keys(a.accounts)) {
              const av = a.accounts[k];
              const bv = b.accounts[k] ?? av;
              accounts[k] = av + (bv - av) * frac;
            }
          }
          return { ts: snapped, val, kind: "projected", accounts };
        }
      }
      const last = pts[pts.length - 1];
      return { ts: snapped, val: last.rem, kind: "projected", accounts: last.accounts || null };
    };

    const showAt = (ts) => {
      const s = sampleAtTs(ts);
      const cx = xOf(s.ts);
      const cy = yOf(s.val);
      if (cx < pad.left || cx > W - pad.right) {
        hideHover();
        return;
      }
      gHover.style.display = "";
      hoverLine.setAttribute("x1", cx.toFixed(1));
      hoverLine.setAttribute("x2", cx.toFixed(1));
      hoverDot.setAttribute("cx", cx.toFixed(1));
      hoverDot.setAttribute("cy", cy.toFixed(1));

      const mainLine = isDrain
        ? `${pointTime(s.ts)} · ${fmtRate(s.val)} · ${s.kind}`
        : `${pointTime(s.ts)} · ${fmtPct(s.val)} left · ${s.kind}${s.resetDelta ? ` · +${fmtPct(s.resetDelta)} reset` : ""}`;

      let subHtml = "";
      if (!isDrain && showAccounts && s.accounts && Object.keys(s.accounts).length > 0) {
        const shades = [1.0, 0.78, 0.58, 0.42];
        const rows = Object.entries(s.accounts)
          .map(([id, rem], idx) => {
            const dotCol = shadeColor(strokeColor, shades[idx % shades.length]);
            return `<div class="tt-acct-line"><span class="tt-acct-left"><i class="tt-dot" style="background:${dotCol}"></i>${formatAccount(id)}</span><span>${fmtPct(rem)}</span></div>`;
          })
          .join("");
        subHtml = `<div class="tt-sub">${rows}</div>`;
      }

      tooltip.innerHTML = `<div>${mainLine}</div>${subHtml}`;
      tooltip.hidden = false;
      const ttW = tooltip.offsetWidth || 220;
      const clampedLeft = Math.max(0, Math.min(W - ttW, cx - ttW / 2));
      tooltip.style.left = `${clampedLeft}px`;
      tooltip.style.top = `${pad.top + 4}px`;
      if (onCrosshairUpdate) onCrosshairUpdate(mainLine);
    };

    const hideHover = () => {
      gHover.style.display = "none";
      tooltip.hidden = true;
      scrubTs = null;
      onCrosshairUpdate?.("");
    };

    const pointAt = (e) => {
      const b = svg.getBoundingClientRect();
      const x = e.clientX - b.left;
      scrubTs = tsOf(x);
      showAt(scrubTs);
    };
    hitRect.addEventListener("pointermove", pointAt);
    hitRect.addEventListener("pointerdown", pointAt);
    hitRect.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "touch") hideHover();
    });
    hitRect.addEventListener("pointercancel", hideHover);

    activeShowAt = showAt;
    activeHideHover = hideHover;
  };

  let activeShowAt = null;
  let activeHideHover = null;
  const onSvgKeyDown = (e) => {
    if (e.key === "Escape") return activeHideHover?.();
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const step = e.shiftKey ? DAY_MS : HOUR_MS;
    const base = scrubTs ?? nowMs;
    scrubTs = Math.max(windowStartMs, Math.min(windowEndMs, base + (e.key === "ArrowRight" ? step : -step)));
    if (activeShowAt) activeShowAt(scrubTs);
  };
  const onSvgBlur = () => {
    if (activeHideHover) activeHideHover();
  };
  svg.addEventListener("keydown", onSvgKeyDown);
  svg.addEventListener("blur", onSvgBlur);

  draw();
  const ro = new ResizeObserver(() => draw());
  ro.observe(container);
  return () => {
    ro.disconnect();
    svg.removeEventListener("keydown", onSvgKeyDown);
    svg.removeEventListener("blur", onSvgBlur);
  };
}
