import { createServer } from "node:http";
import { readFile, mkdir, rename, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { demo } from "./demo.mjs";
import { collect, sample } from "./readings.mjs";

const assets = new Map([
  ["/", "index.html"], ["/app.js", "app.js"], ["/icons.js", "icons.js"], ["/source.js", "source.js"],
  ["/workspace.css", "workspace.css"], ["/providers.js", "providers.js"], ["/workspace.js", "workspace.js"],
  ["/charts.js", "charts.js"], ["/style.css", "style.css"], ["/chart.css", "chart.css"],
]);
const mime = { html: "text/html", js: "text/javascript", css: "text/css" };
const interval = 300_000;

export function dashboard(current) {
  return createServer(async (req, res) => {
    const host = "127.0.0.1:" + req.socket.localPort;
    const origin = "http://" + host;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin) ||
        ![undefined, "none", "same-origin"].includes(req.headers["sec-fetch-site"])) {
      return res.writeHead(403).end();
    }
    if (req.method !== "GET") return res.writeHead(405).end();
    if (req.url === "/healthz") return res.writeHead(200).end("ok");
    if (req.url === "/api/overview") {
      const data = current();
      res.writeHead(data ? 200 : 503, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(data && { ...data, uptime: Math.floor(process.uptime()),
        memoryMB: Math.round(process.memoryUsage().rss / 1048576) }));
    }
    const asset = assets.get(req.url);
    if (!asset) return res.writeHead(404).end();
    try {
      const file = await readFile(new URL("./public/" + asset, import.meta.url));
      res.writeHead(200, { "Content-Type": mime[asset.split(".").pop()] + "; charset=utf-8" }).end(file);
    } catch { res.writeHead(500).end(); }
  });
}

export async function monitor(config, dir = join(homedir(), ".local", "share", "token-hub-oss")) {
  const key = createHash("sha256").update(resolve(config)).digest("hex");
  const path = join(dir, key + ".json");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  let history;
  try {
    history = JSON.parse(await readFile(path, "utf8"));
    if (!Array.isArray(history)) throw Error("Invalid history");
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    history = [];
  }
  return async () => {
    const now = Date.now();
    const accounts = await collect(JSON.parse(await readFile(config, "utf8")), now);
    history = history.filter(p => p.ts > now - 14 * 86400000 && p.ts < now - 60_000);
    history.push(sample(accounts, now));
    const tmp = path + "." + randomUUID();
    await writeFile(tmp, JSON.stringify(history), { mode: 0o600, flag: "wx" });
    await rename(tmp, path);
    return { demo: false, now, accounts, history };
  };
}

async function main() {
  const { values: { port, config } } = parseArgs({ options: {
    port: { type: "string", default: "4318" }, config: { type: "string" },
  } });
  if (!/^\d+$/.test(port) || +port < 1 || +port > 65535 || config === "") throw Error("Invalid options");
  const update = config ? await monitor(config) : async () => {
    const now = Date.now();
    return { demo: true, now, ...await demo(now) };
  };
  let data = await update();
  const server = dashboard(() => data);
  server.on("error", () => { console.error("Cannot listen. Try --port 4320."); process.exitCode = 1; });
  server.listen(+port, "127.0.0.1", () => {
    console.log(`Token Hub · ${config ? "local" : "demo"} · http://127.0.0.1:${+port}`);
    if (config) {
      async function refresh() {
        try { data = await update(); }
        catch { data = null; console.error("Refresh failed. Check your configuration and history directory."); }
        setTimeout(refresh, interval).unref();
      }
      setTimeout(refresh, interval).unref();
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error("Could not start. Check --config, --port and local history permissions. See README.md.");
    process.exitCode = 1;
  });
}
