import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

const directory = join(homedir(), ".local", "share", "token-hub-oss", "claude");
const windows = ["five_hour", "seven_day"];

function cacheFile(id, dir) {
  if (typeof id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,31}$/.test(id) ||
      Object.hasOwn(Object.prototype, id)) throw Error("Invalid alias");
  return join(dir, createHash("sha256").update(id).digest("hex") + ".json");
}

// Only the two quota windows may cross the status-line boundary. Never
// retain paths, session identifiers, transcript content or model metadata.
function pickWindows(input, now) {
  const selected = {};
  for (const name of windows) {
    const value = input?.[name];
    const used = value?.used_percentage;
    const reset = value?.resets_at;
    if (!Number.isFinite(used) || used < 0 || used > 100 ||
        !Number.isSafeInteger(reset) || reset * 1000 <= now || reset * 1000 > 8.64e15) continue;
    selected[name] = { used_percentage: used, resets_at: reset };
  }
  return selected;
}

export async function saveStatus(id, input, now = Date.now(), dir = directory) {
  const file = cacheFile(id, dir);
  const limits = pickWindows(input?.rate_limits, now);
  // Claude also calls the status line before receiving any quota data.
  if (!Object.keys(limits).length) return "Claude · waiting for limits";
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tmp = file + "." + randomUUID();
  await writeFile(tmp, JSON.stringify({ at: now, limits }), { mode: 0o600, flag: "wx" });
  await rename(tmp, file);
  return ["Claude", ...windows.filter(key => limits[key]).map(key =>
    (key === "five_hour" ? "5h " : "7d ") + Math.round(100 - limits[key].used_percentage) + "% left"
  )].join(" · ");
}

export async function readStatus(id, now, dir = directory) {
  const { at, limits } = JSON.parse(await readFile(cacheFile(id, dir), "utf8"));
  if (!Number.isSafeInteger(at) || at > Date.now() + 60_000) return null;
  const recent = pickWindows(limits, now);
  if (!Object.keys(recent).length) return null;
  return {
    measuredAt: at,
    five_hour_pct: recent.five_hour?.used_percentage ?? null,
    seven_day_pct: recent.seven_day?.used_percentage ?? null,
    seven_day_reset: recent.seven_day ? new Date(recent.seven_day.resets_at * 1000).toISOString() : null,
  };
}

async function main() {
  const { values } = parseArgs({ options: { id: { type: "string" } } });
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > 1024 * 1024) throw Error("Input too large");
  }
  console.log(await saveStatus(values.id, JSON.parse(raw)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error("Token Hub could not read Claude status. Check --id, input and cache permissions.");
    process.exitCode = 1;
  });
}
