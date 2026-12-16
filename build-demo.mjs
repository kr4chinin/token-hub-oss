import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { demo } from "./demo.mjs";

// Only the named UI assets and an in-memory demo may enter the Pages artifact.
// The live HTTP client is replaced at build time, including its API URL.
export async function buildDemo(dir) {
  await mkdir(dir);
  for (const file of ["index.html", "style.css", "chart.css", "icons.js", "app.js", "charts.js", "workspace.css", "providers.js", "workspace.js"]) {
    await copyFile(new URL("./public/" + file, import.meta.url), join(dir, file));
  }
  const epoch = Date.UTC(2026, 0, 1);
  const example = await demo(epoch);
  const source = `// Generated from synthetic readings. Anchor the sample to the visitor's clock.
export async function overview() {
  const now = Date.now();
  const shift = now - ${epoch};
  const data = ${JSON.stringify(example)};
  for (const point of data.history) point.ts += shift;
  for (const account of data.accounts) {
    for (const key of ["monthlyResetAt", "seven_day_reset", "geminiResetAt", "claudeResetAt"]) {
      if (account[key]) account[key] = new Date(Date.parse(account[key]) + shift).toISOString();
    }
  }
  return { ...data, now, demo: true, hosted: true };
}
`;
  await writeFile(join(dir, "source.js"), source);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildDemo("site");
}
