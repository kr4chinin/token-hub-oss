import { names, providers, monthly, balance, refill, configRow, validateAccounts, sources, sourceName } from "./providers.js";
import { ICONS } from "./icons.js";
import { fmtDuration, fmtPct, fmtDayTime } from "./charts.js";

const $ = id => document.getElementById(id);
const esc = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const titles = { quota: "Quota", system: "System", accounts: "Accounts", providers: "Providers", diagnostics: "Diagnostics" };
const hour = 3600_000;
const route = () => {
  const key = location.hash.slice(2);
  return location.hash.startsWith("#/") && Object.hasOwn(titles, key) ? key : "quota";
};
const heading = (title, note, actions = "") => `<div class="title row"><div><h1>${title}</h1><small>${note}</small></div>
  <div class="row push">${actions}</div></div>`;
const tile = (label, value, note) => `<div class="tile"><small>${label}</small><strong>${value}</strong><small>${note}</small></div>`;
const badge = (text, warn = false) => `<span class="badge${warn ? " warn" : ""}">${text}</span>`;
const groups = a => a.provider === "antigravity" ? ["gemini", "claude"] : [null];
const available = a => groups(a).some(f => Number.isFinite(balance(a, f)));
const complete = a => groups(a).every(f => Number.isFinite(balance(a, f))) && !a.incomplete;
const accountSource = (a, data) => data.demo ? "Demo" : sourceName[a.source];
const period = key => monthly(key) ? "Monthly" : "Weekly";

function accounts(data, filter) {
  const options = providers.filter(p => data.accounts.some(a => a.provider === p));
  if (!options.includes(filter)) filter = "";
  const select = `<select aria-label="Filter accounts" id="filter"><option value="">All providers</option>${
    options.map(p => `<option value="${p}" ${p === filter ? "selected" : ""}>${names[p]}</option>`).join("")}</select>`;
  const rows = data.accounts.filter(a => !filter || a.provider === filter);
  const sorted = rows.flatMap(a => groups(a).map(f => ({ a, f, rem: balance(a, f), at: refill(a, f) })))
    .sort((x, y) => (Date.parse(x.at) || Infinity) - (Date.parse(y.at) || Infinity));
  return heading("Accounts", "Next resets first · Antigravity shows both model families", select) +
    `<div class="panel listing"><div class="item tableHead"><span>Account</span><span>Source</span><span>Baseline</span><span>Remaining</span><span>Next reset</span></div>
    ${sorted.map(({ a, f, rem, at }) => `<a class="item" href="#/quota" data-jump="${a.provider}" data-group="${f || ""}" style="--accent:var(--${a.provider})">
      <div class="identity">${ICONS[a.provider]}<div><strong>${esc(a.id)}</strong><small>${names[a.provider]} · ${f ? f === "gemini" ? "Gemini" : "Claude" : period(a.provider)}</small></div></div>
      <span>${accountSource(a, data)}</span><span>${fmtPct(a.quotaWeight * 100)}</span>
      <div class="row"><span class="gauge"><i style="width:${rem ?? 0}%"></i></span>${fmtPct(rem)}</div>
      <span>${at ? fmtDuration(Date.parse(at) - data.now) : "—"} <small> ›</small></span>
    </a>`).join("")}</div>`;
}

// One column per hour. A missing reading is distinct from a measured zero.
export function activity(data) {
  const slots = Array(24).fill(0);
  for (const sample of data.history) {
    const index = 23 - Math.floor((data.now - sample.ts) / hour);
    if (index >= 0 && index < 24) slots[index]++;
  }
  return slots;
}
function system(data) {
  const slots = activity(data);
  const peak = Math.max(...slots, 1);
  const running = !data.hosted;
  const count = data.accounts.filter(complete).length;
  const start = data.history[0]?.ts;
  return heading("System", data.hosted ? "Static demo · Synthetic readings in your browser" : "Local server · Process and collection health") +
    `<div class="tiles">${running
    ? tile("Server uptime", fmtDuration(data.uptime * 1000), "Local process") + tile("Memory", data.memoryMB + " MB", "Resident size")
    : tile("Providers", new Set(data.accounts.map(a => a.provider)).size, "Simulated sources") + tile("Collection", "Demo", "Generated dataset")}
    ${tile("Reporting", count + " / " + data.accounts.length, "Full account readings")}
    ${tile("Samples", data.history.length.toLocaleString(), start ? fmtDuration(data.now - start) + " of history" : "No history")}</div>
    <div class="panel"><div class="row"><h2>Sampling activity</h2><small class="push">Last 24 hours</small></div>
      <div class="histogram" role="img" aria-label="Hourly sample counts · ${slots.join(", ")}">
        ${slots.map((n, i) => `<span title="${24 - i}h ago · ${n} samples"><i style="height:${n / peak * 100}%"></i></span>`).join("")}
      </div><div class="row axis"><small>24h ago</small><small>12h ago</small><small>Now</small></div>
      <p>${slots.reduce((sum, n) => sum + n, 0)} samples · ${data.demo ? "15-minute simulated intervals" : "5-minute target interval"}</p>
    </div>
    <div class="panel"><h2>Collection</h2>
      ${[
        ["Latest sample", fmtDayTime(data.now)], ["History", data.demo ? "In memory" : "Local disk · up to 14 days"],
        ["Dashboard", data.hosted ? "GitHub Pages" : "Loopback only"],
        ["Data source", data.demo ? "Synthetic" : "Configured sources"],
      ].map(([label, value]) => `<div class="line row">${label}<span class="push">${value}</span></div>`).join("")}
    </div>`;
}

export function checkAccount(a, now) {
  if (!available(a)) {
    if (a.source === "cli") return ["Unavailable", "Check CLI sign-in and confirm that this plan reports quota."];
    if (a.source === "statusline") return ["Waiting", "Check the Claude status line alias and use a session that reports limits."];
    return ["No balance", "Check the input values and whether the snapshot expired."];
  }
  if (a.provider === "antigravity" && groups(a).some(f => !Number.isFinite(balance(a, f)))) {
    const missing = Number.isFinite(balance(a, "gemini")) ? "Claude" : "Gemini";
    return ["Partial", missing + " has no weekly reading."];
  }
  if (groups(a).some(f => Date.parse(refill(a, f)) - now > (monthly(a.provider) ? 32 : 8) * 24 * hour)) {
    return ["Check reset", "Reset is beyond the expected cycle. Verify the date."];
  }
  if (a.incomplete) return ["Partial", "Review the missing or expired snapshot in Providers."];
  if (a.source === "statusline" && now - a.measuredAt > hour) return ["Last known", "Claude Code last reported " + fmtDuration(now - a.measuredAt) + " ago."];
  if (groups(a).some(f => Number.isFinite(balance(a, f)) && !refill(a, f))) return ["No reset", "Add a reset time for refill forecasts."];
  return ["Reporting", period(a.provider) + " quota and reset available."];
}

function diagnostics(data) {
  const rows = data.accounts.map(a => ({ a, check: checkAccount(a, data.now) }));
  const notices = rows.filter(r => r.check[0] !== "Reporting").length;
  const gaps = data.history.filter((p, i) => i > 0 && p.ts - data.history[i - 1].ts > 64 * 60_000).length;
  return heading("Diagnostics", data.demo ? "Checks against simulated readings" : "Read-only checks against the latest sample",
    '<a class="action" href="#/providers">Provider settings ›</a>') +
    `<div class="panel"><div class="row"><h2>Source checks</h2><span class="push">${badge(notices ? notices + " to review" : "All reporting", notices)}</span></div>
    ${rows.map(({ a, check: [status, reason] }) => `<div class="line row">${ICONS[a.provider]}<div><strong>${names[a.provider]} · ${esc(a.id)}</strong><small>${reason}</small></div>
        <span class="push">${badge(status, status !== "Reporting")}</span></div>`).join("")}</div>
    <div class="panel"><h2>History checks</h2>
      <div class="line row">Sampling gaps over 64 minutes <span class="push">${gaps}</span></div>
      <div class="line row">Latest sample <span class="push">${fmtDayTime(data.now)}</span></div>
      <p>Long gaps are excluded from the burn rate. Empty accounts still count as reporting.</p>
    </div>`;
}

function settings(draft, dirty, demo) {
  const blocked = draft.some(row => row.incomplete);
  return heading("Providers", "Configure account sources and reference weights", '<button id="add">+ Account</button>') +
    `<div class="panel export row"><div><strong>${dirty ? "Unsaved configuration" : demo ? "Example configuration" : "Configuration draft"}</strong>
      <small>${demo ? "Replace the demo accounts with your own. " : ""}Edits stay in this tab. Download the JSON and use it with <code>--config</code>.</small></div>
      <div class="row push"><button id="revert" ${dirty ? "" : "disabled"}>Reset</button><button class="primary" id="download" ${draft.length && !blocked ? "" : "disabled"}>Download JSON</button></div></div>
    ${blocked ? '<p role="alert" class="review">Some snapshots are missing, invalid or expired. Update or remove the flagged accounts before exporting.</p>' : ""}
    <div class="settingsGrid">${providers.map(key => `<div class="panel">
      <div class="row">${ICONS[key]}<h2>${names[key]}</h2><button class="push" data-add="${key}" aria-label="Add ${names[key]} account">+</button></div>
      <small>${period(key)} · ${sources(key).map(s => sourceName[s]).join(" or ")}</small>
      ${draft.map((a, i) => a.provider === key ? `<div class="row line"><div><strong>${esc(a.id)}</strong> ${a.incomplete ? badge("Review", true) : ""}
        <small>${sourceName[a.source]} · ${a.weight == null && a.provider === "codex" && a.source === "cli" ? "Auto" : fmtPct((a.weight ?? 1) * 100)}</small></div>
        <button class="push" data-edit="${i}">Edit</button></div>` : "").join("") || '<p>No accounts configured</p>'}
    </div>`).join("")}</div>
    <p><a href="https://github.com/kr4chinin/token-hub-oss#connect-your-data" target="_blank" rel="noopener">Setup instructions ↗</a></p>`;
}

function editAccount(row, index, draft, save) {
  const dialog = $("editor");
  const input = (label, name, value, options = 'type="number" min="0" max="100" step="any"') =>
    `<label>${label}<input name="${name}" ${options} value="${esc(value ?? "")}"></label>`;
  const snapshotFields = (key, a, prefix = "") => {
    const fields = monthly(key) ? input("Monthly left %", "monthlyRemaining", a.monthlyRemaining)
      + input("Budget", "budget", a.budget, 'type="number" min="0" step="any"')
      + input("Spent", "spent", a.spent, 'type="number" min="0" step="any"')
      : input("Weekly left %", prefix + "weeklyRemaining", a.weeklyRemaining)
      + input("5h left %", prefix + "fiveHourRemaining", a.fiveHourRemaining);
    return fields + input("Reset time (ISO)", prefix + "resetAt", a.resetAt, 'type="text" placeholder="YYYY-MM-DDThh:mm:ssZ"');
  };
  const select = (name, values, selected, labels) => `<select name="${name}">${values.map(v =>
    `<option value="${v}" ${v === selected ? "selected" : ""}>${labels[v]}</option>`).join("")}</select>`;
  dialog.innerHTML = `<form><h2 id="edit-title">${index < 0 ? "Add account" : "Edit account"}</h2>
    <div class="fields"><label>Provider${select("provider", providers, row.provider, names)}</label>
    <label>Alias<input name="id" maxlength="32" value="${esc(row.id || "")}" required></label>
    <label id="sourceField"></label>${input("Weight", "weight", row.weight, 'type="number" min="0.01" max="100" step="any" placeholder="Auto"')}</div>
    <div id="extra"></div><p id="invalid" role="alert"></p>
    <div class="row">${index >= 0 ? '<button type="button" id="remove">Remove</button>' : ""}
    <button type="button" id="cancel" class="push">Cancel</button><button class="primary">Apply to draft</button></div></form>`;
  const form = dialog.querySelector("form");
  const entries = new Map(), chosen = new Map();
  let previous;
  function fields() {
    if (previous) entries.set(previous, Array.from($("extra").querySelectorAll("input"), el => [el.name, el.value]));
    const key = form.elements.provider.value;
    const entry = row.provider === key ? row : {};
    const source = form.elements.source.value;
    previous = key + "/" + source;
    chosen.set(key, source);
    form.elements.weight.placeholder = key === "codex" && source === "cli" ? "Auto" : "1";
    $("invalid").textContent = "";
    let html = "";
    if (form.elements.source.value === "snapshot") {
      html = monthly(key) ? "<p>Enter a percentage or a budget and spend in matching units. For unequal budgets, set weights in proportion to each budget.</p>" : "";
      html += key === "antigravity" ? ["gemini", "claude"].map(f => `<h3>${f === "gemini" ? "Gemini" : "Claude"}</h3><div class="fields">${snapshotFields(key, entry[f] || {}, f + ".")}</div>`).join("")
        : `<div class="fields">${snapshotFields(key, entry)}</div>`;
    } else html = key === "claude" ? "<p>Use the same alias in the Claude Code status line.</p>" : "<p>Uses the signed-in local CLI.</p>";
    $("extra").innerHTML = html;
    for (const [name, value] of entries.get(previous) || []) form.elements.namedItem(name).value = value;
  }
  function update() {
    const key = form.elements.provider.value;
    $("sourceField").innerHTML = "Source" + select("source", sources(key), chosen.get(key) ?? (key === row.provider ? row.source : null), sourceName);
    form.elements.source.onchange = fields;
    fields();
  }
  form.elements.provider.onchange = update;
  update();
  $("cancel").onclick = () => dialog.close();
  if (index >= 0) $("remove").onclick = () => { save(draft.filter((_, i) => i !== index)); dialog.close(); };
  form.onsubmit = e => {
    e.preventDefault();
    try {
      const values = Object.fromEntries(new FormData(form));
      const next = { provider: values.provider, id: values.id.trim(), source: values.source };
      for (const [name, value] of Object.entries(values)) {
        if (!value || ["id", "source", "provider"].includes(name)) continue;
        const [group, field] = name.split(".");
        const target = field ? (next[group] ??= {}) : next;
        if (name.endsWith("resetAt")) {
          if (!/(Z|[+-]\d\d:\d\d)$/i.test(value) || !(Date.parse(value) > Date.now())) throw Error("Enter a future date with a time zone.");
          if (Date.parse(value) - Date.now() > (monthly(next.provider) ? 32 : 8) * 24 * hour)
            throw Error("Choose a reset date within the next billing cycle.");
          target.resetAt = new Date(value).toISOString();
        } else target[field || name] = Number(value);
      }
      if (monthly(next.provider)) {
        const pair = next.budget > 0 && next.spent != null;
        if (next.monthlyRemaining != null ? (next.budget != null || next.spent != null) : !pair)
          throw Error("Choose either monthly left or both budget and spent.");
      } else if (next.source === "snapshot") {
        const slots = next.provider === "antigravity" ? [next.gemini, next.claude].filter(Boolean) : [next];
        if (!slots.length || slots.some(r => r.weeklyRemaining == null))
          throw Error("Add a weekly balance for each configured family.");
      }
      const copy = draft.slice();
      copy[index < 0 ? copy.length : index] = next;
      validateAccounts(copy);
      save(copy);
      dialog.close();
    } catch (err) { $("invalid").textContent = err.message; }
  };
  dialog.showModal();
}

export function workspace({ render, choose }) {
  const mob = matchMedia("(max-width: 800px)");
  const sidebar = $("sidebar"), page = $("page"), main = document.querySelector("main");
  let filter = "", draft = [], dirty = false, collapsed = false;
  try { collapsed = localStorage.getItem("collapsed") === "1"; } catch {}
  function layout(open = false) {
    const drawer = mob.matches && open;
    document.body.classList.toggle("collapsed", !mob.matches && collapsed);
    document.body.classList.toggle("drawer", drawer);
    $("workspace").inert = drawer;
    sidebar.inert = mob.matches && !drawer;
    $("shade").hidden = !drawer;
    $("menu").setAttribute("aria-expanded", String(mob.matches ? drawer : !collapsed));
    if (drawer) $("closeMenu").focus();
  }
  function close() { layout(); $("menu").focus(); }
  layout();
  mob.addEventListener("change", () => layout());
  $("menu").onclick = () => {
    if (!mob.matches) {
      collapsed = !collapsed;
      try { localStorage.setItem("collapsed", collapsed ? "1" : "0"); } catch {}
    }
    layout(true);
  };
  $("closeMenu").onclick = $("shade").onclick = close;
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !$("shade").hidden) close();
  });
  sidebar.addEventListener("click", e => {
    if (mob.matches && e.target.closest("a")) close();
  });
  window.addEventListener("hashchange", () => {
    if ($("editor").open) $("editor").close();
    layout();
    render();
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });
  function save(rows) {
    draft = rows;
    dirty = true;
    render();
  }
  page.addEventListener("change", e => {
    if (e.target.id === "filter") { filter = e.target.value; render(); $("filter").focus(); }
  });
  page.addEventListener("click", e => {
    const jump = e.target.closest("[data-jump]");
    if (jump) choose(jump.dataset.jump, jump.dataset.group);
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "add" || b.dataset.add) editAccount({ provider: b.dataset.add || "claude" }, -1, draft, save);
    if (b.dataset.edit != null) editAccount(draft[+b.dataset.edit], +b.dataset.edit, draft, save);
    if (b.id === "revert") { dirty = false; render(); }
    if (b.id === "download" && draft.length && !draft.some(row => row.incomplete)) {
      const blob = new Blob([JSON.stringify({ accounts: draft }, null, 2) + "\n"], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "accounts.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  });
  return { show(data) {
    const key = route();
    $("location").textContent = titles[key];
    document.title = "Token Hub · " + titles[key];
    for (const a of sidebar.querySelectorAll("nav a")) {
      if (a.hash === "#/" + key) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    $("status").textContent = data ? data.demo ? "Demo data" : "Local data" : "Offline";
    $("offline").hidden = !!data;
    $("quota").hidden = !data || key !== "quota";
    $("hint").hidden = $("quota").hidden;
    page.hidden = !data || key === "quota";
    $("total").textContent = data?.accounts.length ?? "";
    const reporting = data?.accounts.filter(complete).length;
    $("health").classList.toggle("warning", !data || reporting !== data.accounts.length);
    $("health").querySelector("span").textContent = data ? `${reporting} / ${data.accounts.length} reporting` : "Disconnected";
    $("health").setAttribute("aria-label", $("health").textContent + " · Open diagnostics");
    if (!data) { page.replaceChildren(); $("cards").replaceChildren(); $("details").replaceChildren(); return false; }
    if (key === "quota") { page.replaceChildren(); return true; }
    if (key === "accounts") page.innerHTML = accounts(data, filter);
    if (key === "system") page.innerHTML = system(data);
    if (key === "diagnostics") page.innerHTML = diagnostics(data);
    if (key === "providers") {
      if (!dirty && !$("editor").open) draft = data.accounts.map(configRow);
      page.innerHTML = settings(draft, dirty, data.demo);
    }
    return false;
  } };
}
