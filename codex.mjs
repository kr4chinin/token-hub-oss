import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

// Use the installed client's read-only API. No model turns or login changes.
// Keep stderr, unrelated notifications and the raw account response out of the overview.
export function readCodexUsage(bin, timeoutMs = 10_000) {
  return new Promise((resolve) => {
    const child = spawn(bin, ["app-server", "--listen", "stdio://"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = createInterface({ input: child.stdout });
    const timer = setTimeout(() => finish(null), timeoutMs);
    let done = false;
    let account;
    let expected = 1;
    function finish(result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      if (child.pid && child.exitCode === null && !child.signalCode) {
        child.kill();
        const stop = setTimeout(() => child.kill("SIGKILL"), 1000);
        stop.unref();
        child.once("close", () => clearTimeout(stop));
      }
      resolve(result);
    }
    function send(id, method, params) {
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    }
    child.once("error", () => finish(null));
    child.once("close", () => finish(null));
    child.stdin.on("error", () => finish(null));
    // readline forwards errors from stdout to its own error event.
    lines.on("error", () => finish(null));
    lines.on("line", (line) => {
      if (done) return;
      let reply;
      try { reply = JSON.parse(line); } catch { return; }
      if (reply?.method || reply?.id !== expected) return;
      if (reply.error || !reply.result) return finish(null);
      if (expected === 1) {
        send(undefined, "initialized");
        send(++expected, "account/read", { refreshToken: false });
      } else if (expected === 2) {
        account = reply.result.account;
        if (account?.type !== "chatgpt") return finish(null);
        send(++expected, "account/rateLimits/read");
      } else {
        finish({ plan: account.planType, limits: reply.result });
      }
    });
    send(1, "initialize", { clientInfo: { name: "token_hub", title: "Token Hub", version: "0.2.0" } });
  });
}

export function parseQuota({ limits, plan }) {
  const bucket = limits?.rateLimitsByLimitId?.codex ?? limits?.rateLimits;
  if (!bucket || (bucket.limitId && bucket.limitId !== "codex")) return null;
  const reading = { five_hour_pct: null, five_hour_reset: null, seven_day_pct: null, seven_day_reset: null };
  for (const w of [bucket.primary, bucket.secondary]) {
    if (!Number.isFinite(w?.usedPercent) || w.usedPercent < 0 || w.usedPercent > 100) continue;
    // A weekly-only plan can return the week as its primary window.
    const key = w.windowDurationMins === 10080 ? "seven_day" : w.windowDurationMins === 300 ? "five_hour" : null;
    if (!key) continue;
    reading[key + "_pct"] = w.usedPercent;
    const ms = w.resetsAt * 1000;
    if (Number.isFinite(w.resetsAt) && ms > 0 && ms <= 8.64e15) reading[key + "_reset"] = new Date(ms).toISOString();
  }
  if (reading.five_hour_pct == null && reading.seven_day_pct == null) return null;
  const planType = bucket.planType || plan;
  const full = reading.seven_day_pct >= 99.5 ? "7d" : reading.five_hour_pct >= 99.5 ? "5h" : null;
  return {
    ...reading,
    planType: typeof planType === "string" && /^[a-z0-9_-]{1,32}$/i.test(planType) ? planType : null,
    exhausted: Boolean(full),
    exhausted_reason: full ? full + ">=100%" : null,
  };
}
