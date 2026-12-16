# Contributing to Token Hub

A good bug report includes the Node.js version, operating system, relevant CLI version, steps to reproduce and the expected result. Reproduce with demo mode or a minimal synthetic configuration. For sensitive reports, follow [SECURITY.md](SECURITY.md).

## Run locally

Use Node.js 22 or newer. Clone your fork, create a topic branch and run `node server.mjs`. Open [127.0.0.1:4318](http://127.0.0.1:4318). The demo uses fictional accounts and requires no sign-in. There is no package installation step.

## Make a change

- For a new source, validate the input in [readings.mjs](readings.mjs). Return only the fields used by the dashboard. Never return raw CLI output, error messages, credentials or real account identifiers.
- For quota math, add a regression case under [test](test/) before editing [charts.js](public/charts.js). Include changes of plan, a refill, a missing reading and an empty balance where relevant.
- For UI changes, check both themes and a narrow viewport. Test keyboard navigation, both percentage scales and unavailable readings. Use the synthetic demo for screenshots.
- For hosted demo changes, keep [build-demo.mjs](build-demo.mjs) restricted to named public assets and generated data. The static site must work under a project subpath without a local server API.

## Verify and submit

Run `node --test` from the project root. Run `node build-demo.mjs` to create a fresh `site/` for inspection. The builder refuses to overwrite an existing directory. Move any previous output aside before rebuilding.

Open a pull request against `main`. Explain the user-visible behavior, the reason for the change and how you tested it. Include demo screenshots for visual changes. Keep local configurations, logs, histories, caches and build output out of Git.

CI runs the tests and checks browser JavaScript on Node.js 22, 24 and 26. Pull requests never deploy. After a push to the upstream main branch passes, GitHub Actions publishes the generated demo to Pages.

Contributions are released under the [MIT license](LICENSE).
