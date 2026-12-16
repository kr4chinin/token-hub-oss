import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { buildDemo } from "../build-demo.mjs";
import { readStatus, saveStatus } from "../claude-status.mjs";
import { collect, sample } from "../readings.mjs";
import { buildPoolModel } from "../public/charts.js";

async function temp(t) {
  const root = await mkdtemp(join(tmpdir(), "hub-adapters-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

const now = Math.floor(Date.now() / 1000) * 1000;
const limits = {
  five_hour: { used_percentage: 0, resets_at: now / 1000 + 3600 },
  seven_day: { used_percentage: 46.5, resets_at: now / 1000 + 86400, extra: "canary" },
  spend_limit: { used_percentage: 55, extra: "canary" },
};
const row = { provider: "claude", id: "Studio", source: "statusline", weight: 0.5 };

test("Claude Code stdin adapter retains only usable quota fields and a timestamp", async t => {
  const dir = await temp(t);
  await saveStatus(row.id, { rate_limits: limits, transcript_path: "canary" }, now, dir);
  const names = await readdir(dir);
  assert.equal(names.length, 1);
  const file = join(dir, names[0]);
  if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.doesNotMatch(await readFile(file, "utf8"), /canary|transcript|spend_limit/);
  const config = { accounts: [row] };
  const status = (id, ts) => readStatus(id, ts, dir);
  const [a] = await collect(config, now, undefined, status);
  assert.equal(a.five_hour_pct, 0);
  assert.equal(a.seven_day_pct, 46.5);
  assert.equal(a.measuredAt, now);
  assert.equal(sample([a], now).claude.capacity, 50);
  await saveStatus(row.id, {}, now + 1, dir);
  const later = await status(row.id, now + 3600_000);
  assert.equal(later.five_hour_pct, null);
  assert.equal(later.seven_day_pct, 46.5);
  assert.equal(await status(row.id, now + 86400_000), null);
  const [other] = await collect({ accounts: [{ ...row, id: "Elsewhere" }] }, now, undefined, status);
  assert.equal(other.probe_ok, false);
  await assert.rejects(collect({ accounts: [{ ...row, provider: "grok" }] }, now));
  await assert.rejects(saveStatus("../invalid", {}, now, dir));
});

test("invalid and missing windows never appear as zero consumption", async t => {
  const dir = await temp(t);
  const input = { rate_limits: { five_hour: { ...limits.five_hour, used_percentage: 200 },
    seven_day: { ...limits.seven_day, resets_at: now / 1000 } } };
  await saveStatus(row.id, input, now, dir);
  assert.deepEqual(await readdir(dir), []);
  await saveStatus(row.id, { rate_limits: { five_hour: limits.five_hour } }, now, dir);
  const r = await readStatus(row.id, now, dir);
  assert.equal(r.five_hour_pct, 0);
  assert.equal(r.seven_day_pct, null);
});

test("the actual Claude helper runs offline and never echoes raw input", async t => {
  const home = await temp(t);
  const run = input => spawnSync(process.execPath, ["claude-status.mjs", "--id", "Studio"], {
    env: { ...process.env, HOME: home, USERPROFILE: home }, input, encoding: "utf8",
    timeout: 5000, maxBuffer: 16384,
  });
  const ok = run(JSON.stringify({ rate_limits: limits, session_id: "canary" }));
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /5h 100% left.*7d 54% left/);
  assert.doesNotMatch(ok.stdout + ok.stderr, /canary/);
  const bad = run("{canary");
  assert.equal(bad.status, 1);
  assert.doesNotMatch(bad.stdout + bad.stderr, /canary/);
});

test("re-reading an inactive status line cannot create a series of idle samples", async () => {
  const accounts = await collect({ accounts: [row] }, now, undefined,
    async () => ({ measuredAt: now, seven_day_pct: 65 }));
  const history = [0, 10, 20, 30, 40].map(m => sample(accounts, now + m * 60_000));
  const pool = buildPoolModel({ accounts, history, provider: "claude", nowMs: now + 2400_000,
    windowStartMs: now, windowEndMs: now + 86400_000, burnWindowHours: 3, futureMult: 1 });
  assert.equal(pool.recordedAll.length, 1);
  assert.equal(pool.burn.source, "7d-avg");
});

test("Pages serves a closed list of relative assets with only generated data", async t => {
  const root = await temp(t), site = join(root, "site");
  await writeFile(join(root, "package.json"), '{"type":"module"}');
  await buildDemo(site);
  await assert.rejects(buildDemo(site), { code: "EEXIST" });
  const files = await readdir(site);
  assert.deepEqual(files.sort(), ["app.js", "chart.css", "charts.js", "icons.js", "index.html", "providers.js", "source.js", "style.css", "workspace.css", "workspace.js"]);
  for (const name of files) {
    const text = await readFile(join(site, name), "utf8");
    assert.doesNotMatch(text, /fetch\(|\/api\/overview|127\.0\.0\.1|node:child_process|(?:src|href)="\//);
  }
  const { overview } = await import(pathToFileURL(join(site, "source.js")));
  const data = await overview();
  assert.equal(data.hosted, true);
  assert.equal(data.demo, true);
  assert.equal(data.accounts.length, 9);
  assert.equal(data.history.at(-1).ts, data.now);
  assert.ok(data.accounts.every(a => a.source === "snapshot"));
  assert.ok(data.accounts.every(a => Date.parse(a.seven_day_reset ?? a.geminiResetAt ?? a.monthlyResetAt) > data.now));
});
