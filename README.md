# Token Hub

**Will your coding quota last until the next reset?** Track weekly balances for Claude, Codex, Antigravity and Grok alongside monthly budgets for GitHub Copilot and Cursor. See when each account refills and how the answer changes if you double your pace.

[Try the interactive demo](https://kr4chinin.github.io/token-hub-oss/) · [Download v0.3.0](https://github.com/kr4chinin/token-hub-oss/releases/tag/v0.3.0) · [Connect your data](#connect-your-data) · [How forecasting works](#how-forecasting-works) · [Contribute](CONTRIBUTING.md) · [MIT](LICENSE)

![Dark dashboard with nine fictional accounts, recorded quota and upcoming weekly resets](docs/images/overview.png)

## Try it in a minute

Use **Node.js 22+**. The server and UI have zero npm dependencies.

```sh
git clone https://github.com/kr4chinin/token-hub-oss.git
cd token-hub-oss
node server.mjs
```

Open [http://127.0.0.1:4318](http://127.0.0.1:4318). If you downloaded the ZIP, unzip it and run `node server.mjs` inside the extracted directory. Use `--port 4320` if the default port is busy. Stop with Ctrl+C.

The default demo generates ten days of synthetic readings in memory. No sign-in, provider requests or disk history. Click a card, turn on **Accounts**, then switch from **Current pace** to **Double pace**. The solid line is the recorded example. The dashed line shows the new forecast. Focus the chart and use the arrow keys to inspect points.

## Explore the workspace

Collapse the sidebar with the panel button. On smaller screens the same button opens a drawer. Every view has a direct link.

- [Quota](https://kr4chinin.github.io/token-hub-oss/#/quota) compares providers and projects refills.
- [Accounts](https://kr4chinin.github.io/token-hub-oss/#/accounts) sorts balances by reset time. Select a row to open the corresponding graph.
- [System](https://kr4chinin.github.io/token-hub-oss/#/system) shows reporting coverage and hourly sample counts. The local server also reports uptime and memory.
- [Providers](https://kr4chinin.github.io/token-hub-oss/#/providers) builds a configuration in the current tab. Edit sources and weights, then download the JSON. Review the downloaded file before using it with `--config`. The editor reconstructs supported fields from available readings. An Antigravity snapshot needs a weekly balance for each family you fill in. A single family still works and is marked partial. Keep your original file. Missing, invalid or expired snapshots are flagged for review and block the download until edited or removed.
- [Diagnostics](https://kr4chinin.github.io/token-hub-oss/#/diagnostics) explains missing readings and gaps without exposing raw CLI output.

## Connect your data

Start with a file outside the repository. This example uses your existing Codex CLI session. Only enable a CLI that you trust and have already signed in to.

```sh
mkdir -p ~/.config/token-hub
```

Save the following as `~/.config/token-hub/accounts.json`.

```json
{
  "accounts": [
    { "provider": "codex", "id": "Personal", "source": "cli" }
  ]
}
```

```sh
node server.mjs --config ~/.config/token-hub/accounts.json
```

The server reads the file on startup and every five minutes. The page checks for updates every 30 seconds. Copy the entries you want from [example.json](example.json). Its CLI rows query the respective provider. The Claude status line needs the setup below. Snapshot rows contain illustrative values. Remove examples before relying on the totals.

| Provider | Optional local CLI | JSON snapshot |
| --- | --- | --- |
| Codex | [Codex app server](https://developers.openai.com/codex/app-server/) over stdio using `account/read` and `account/rateLimits/read` | Yes |
| Grok | `grok usage --json` with `status`, `usedPercent` and optional ISO `resetsAt` | Yes |
| Claude | [Claude Code status line](#automatically-collect-claude-code-quotas) | Yes |
| Antigravity | Snapshot only | Separate `gemini` and `claude` objects |
| GitHub Copilot | Snapshot only | Monthly AI credit budget |
| Cursor | Snapshot only | Monthly usage pool |

One CLI row per supported provider follows the currently signed-in account. Use a new alias when switching identities to keep the histories distinct. Third-party CLI formats and plan availability can change. A missing CLI, unavailable window or failed probe displays a dash. Other rows still work.

### Automatically collect Claude Code quotas

Claude Code sends five-hour and weekly limits to its [status line](https://code.claude.com/docs/en/statusline) after a response that includes usage information. Each window is optional. Availability depends on your account and session.

1. Add this row to the `accounts` array in your Token Hub config. Give each profile its own alias.

   ```json
   { "provider": "claude", "id": "Studio", "source": "statusline" }
   ```

2. In the repository directory run `node -p "require('node:path').resolve('claude-status.mjs')"`. Copy the printed path into the following snippet. Merge the `statusLine` field into your Claude Code user settings (`~/.claude/settings.json` on macOS and Linux). Keep your other settings. If you already have a status line, use the integration below instead.

   ```json
   {
     "statusLine": {
       "type": "command",
       "command": "node \"/absolute/path/to/claude-status.mjs\" --id Studio"
     }
   }
   ```

3. Start a Claude Code session and use it normally. Once limits arrive, the status line shows the remaining percentages. Run Token Hub with `--config`. A running hub picks up the reading on its next five-minute refresh. Check the **Seen** time in the account row.

The alias must match in both places. The helper uses the most recent valid reading until each window expires. Before the first reading the row shows **Waiting**. A blank update leaves previously observed windows intact. New readings replace the previous set. Use separate aliases for separate logins. The helper does not identify your account.

**Keeping a custom status line.** If your existing script already reads the JSON into a shell variable named `input`, insert this line after reading stdin. Preserve the rest of your script and use your actual helper path.

```sh
printf '%s' "$input" | node "/absolute/path/to/claude-status.mjs" --id Studio >/dev/null || true
```

No API key or separate Claude login is needed. To disconnect, restore your previous status line and remove the matching row. You can also continue using a [manual snapshot](#feed-a-snapshot).

### Monthly budgets for GitHub Copilot and Cursor

Use `copilot` for a [monthly GitHub AI credit allowance](https://docs.github.com/en/copilot/how-tos/manage-and-track-spending/monitor-ai-usage) and `cursor` for [Cursor plans with monthly usage pools](https://cursor.com/docs/account/billing). Enter a single pool in matching units or supply its percentage remaining. Token Hub reads the configured file every five minutes. You can update it manually or have your own exporter replace it. These two sources do not sign in to the providers.

```json
{
  "accounts": [
    { "provider": "copilot", "id": "Projects", "budget": 1000, "spent": 520 },
    { "provider": "cursor", "id": "Design", "monthlyRemaining": 26 }
  ]
}
```

The example leaves 48% and 26% respectively. Use either `monthlyRemaining` or a positive `budget` plus nonnegative `spent`. A spend above budget leaves zero. Include a future `resetAt` with timezone for a refill forecast. Monthly cycles advance by calendar month in UTC, with short months clamped to the last day. Keep weekly and monthly allowances separate. For a pool of two budgets of 100 and 500 units, enter weights of 1 and 5. The dashboard shows 32 days of monthly projections and preserves the original reset day across short months.

![Monthly Copilot forecast with a reset visible two weeks ahead](docs/images/month.png)

### Feed a snapshot

Use this format for a manual reading or have your own exporter atomically replace the file. Only use data you are authorized to access. An omitted `source` means `snapshot`.

```json
{
  "accounts": [
    { "provider": "claude", "id": "Studio", "weight": 1, "weeklyRemaining": 60, "fiveHourRemaining": 23 },
    { "provider": "claude", "id": "Travel", "weight": 0.5, "weeklyRemaining": 80 },
    { "provider": "antigravity", "id": "Lab", "gemini": { "weeklyRemaining": 81 }, "claude": { "weeklyRemaining": 24 } }
  ]
}
```

- Use 1–24 entries. Each `id` is a display alias unique within its provider. Start with a letter or digit and use up to 32 ASCII letters, digits, spaces, underscores or hyphens. Avoid names inherited from `Object.prototype`.
- Enter **remaining** percentages from 0 to 100. Zero means empty. Missing weekly readings are excluded from both the balance and capacity. The optional five-hour window is shown separately. The editor requires a weekly reading to generate a weekly snapshot.
- Add an optional `resetAt` ISO timestamp with a timezone next to `weeklyRemaining`, inside each family for Antigravity. Replace expired snapshots with new readings. Without a reset time, a snapshot remains unchanged until you update it and the forecast assumes no refill.
- `weight` may range from 0.01 to 100. If omitted, Codex CLI readings tagged `promax` use 2.5 (250%). All other readings default to 1. An explicit weight always wins, including `1`. It describes capacity per cycle relative to your reference plan. Choose a reference separately for each provider. It is a manual estimate, independent of billing.

## Read the numbers

In the example above, Studio contributes 60 points and Travel contributes 40. **Baseline %** shows **100% of 150%** remaining. **Pool %** shows **67% of 100%**. Both describe the same balance. The account table always shows native percentages.

For a plan you estimate has 2.5 times the reference capacity, set `"weight": 2.5`. A native reading of 64% then gives you 160% of a possible 250%. Quotas from different providers are never added together.

![Light dashboard with Codex hourly consumption and rolling average](docs/images/drain.png)

## How forecasting works

Token Hub measures declines per account so one refill cannot erase another account’s spending. It ignores transitions between different weights on the same account, excludes sampling gaps longer than 64 minutes from measured time and prefers the last three hours. It falls back to a longer observed average and finally estimates from the current cycle balance. Sparse or infrequently updated snapshots make that estimate less useful.

The projection spends the account with the earliest known reset first, refills it on schedule and repeats known resets at the corresponding weekly or monthly interval. It ignores short-window throttles. **Half pace** and **Double pace** change only the simulation. The app never routes requests or switches accounts. Use this as a planning estimate, not a provider guarantee.

<details>
<summary>See the narrow layout with the Antigravity family selector</summary>

<img src="docs/images/mobile.png" width="350" alt="Antigravity quota on a narrow screen">

</details>

## Local data and troubleshooting

- Open the exact `127.0.0.1` URL on the same computer. The narrow layout works in a small window. The server does not provide remote access, authentication or TLS. Keep it off shared networks. See [SECURITY.md](SECURITY.md).
- The local **System** panel shows the local server process, sample count and collection mode. Demo readings represent one frozen example.
- Configured runs keep up to 14 days of samples under `~/.local/share/token-hub-oss/`, keyed by a hash of the absolute config path. Stop the server before removing a history file. Moving your config starts a new history. Use one running instance per config.
- If the chart is blank, check your CLI sign-in, your selected family and the snapshot date. An expired or invalid `resetAt` marks the snapshot unavailable. A new history needs multiple readings for measured drain.
- Sidebar state, theme, scale and selected provider are stored in browser local storage. No analytics, external fonts or remote scripts.

## Development

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the test matrix and pull request checklist. The [hosted demo](https://kr4chinin.github.io/token-hub-oss/) uses synthetic readings generated at build time and shifted to your local clock. The hosted System page shows generated sample statistics.

Run `node --test`. Tests use synthetic inputs, a temporary directory and a loopback server. No provider accounts are required.

| File | Responsibility |
| --- | --- |
| [readings.mjs](readings.mjs) and [codex.mjs](codex.mjs) | Validate aliases, read supported sources and produce normalized samples |
| [server.mjs](server.mjs) | Sampling, local history and read-only HTTP endpoints |
| [claude-status.mjs](claude-status.mjs) | Claude Code status line and filtered local cache |
| [build-demo.mjs](build-demo.mjs) | Static Pages build with synthetic data |
| [demo.mjs](demo.mjs) | Synthetic account timelines |
| [public/charts.js](public/charts.js) | Weighted balances, simulation and interactive SVG charts |
| [public/workspace.js](public/workspace.js) and [public/providers.js](public/providers.js) | Navigation, diagnostics and configuration editor |
| [public/app.js](public/app.js) | Dashboard controls and per-account detail |

To add an adapter, map its readings in `readings.mjs`, keep raw responses out of the overview and add a synthetic test for missing, empty and refilled windows. Keep credentials, local configuration, logs and real screenshots out of contributions.

Inspired by [Theo’s quota dashboard notes](https://gist.github.com/t3dotgg/59a521d2ee8d70aaf90e280c175072af). Independent project. Provider names belong to their respective owners.
