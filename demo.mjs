import { collect, sample } from "./readings.mjs";

const hour = 3_600_000;
const day = 24 * hour;

// Integrate a repeating series of sessions. Align the demo to opening time
// so that the most recent three hours always contain a useful example.
function windowAt(ts, offset, untilReset, speed, phase) {
  const elapsed = ((offset - untilReset) % 168 + 168) % 168;
  const usage = t => t + 2.5 * Math.sin(t * Math.PI / 12 + phase) + 0.33 * Math.sin(1.4 * t);
  const spent = speed * (usage(offset) - usage(offset - elapsed));
  return {
    weeklyRemaining: Math.round(Math.min(100, Math.max(0, 100 - spent)) * 10) / 10,
    fiveHourRemaining: Math.round(58 + 36 * Math.sin(offset * 0.42 + phase)),
    resetAt: new Date(ts + (168 - elapsed) * hour).toISOString(),
  };
}

export async function demo(now) {
  const history = [];
  let accounts;
  for (let ts = now - 10 * day; ts <= now; ts += hour / 4) {
    const at = (...args) => windowAt(ts, (ts - now) / hour, ...args);
    const daysAgo = (now - ts) / day;
    const cycle = (daysLeft, remaining) => ({
      monthlyRemaining: Math.round((remaining + daysAgo * (100 - remaining) / (30 - daysLeft) +
        0.35 * Math.sin(daysAgo * 4)) * 10) / 10,
      resetAt: new Date(now + daysLeft * day).toISOString(),
    });
    accounts = await collect({ accounts: [
      { provider: "claude", id: "Studio", ...at(19, 0.57, 1.5) },
      { provider: "claude", id: "Research", ...at(79, 0.59, 2.5) },
      { provider: "claude", id: "Travel", weight: 0.5, ...at(140, 0.68, 0.4) },
      { provider: "codex", id: "Workshop", weight: 2.5, ...at(94, 0.48, 0.35) },
      { provider: "antigravity", id: "Sandbox", gemini: at(58, 0.43, 2), claude: at(104, 0.6, 1) },
      { provider: "antigravity", id: "Lab", gemini: at(122, 0.71, 0.6), claude: at(36, 0.56, 2) },
      { provider: "grok", id: "Personal", ...at(25, 0.46, 2) },
      { provider: "copilot", id: "Projects", ...cycle(14, 48) },
      { provider: "cursor", id: "Design", ...cycle(8, 26) },
    ] }, ts);
    history.push(sample(accounts, ts));
  }
  return { accounts, history };
}
