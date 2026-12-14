# Security and privacy

Token Hub is intended for a single user on a trusted computer. The HTTP server binds to IPv4 loopback and accepts GET requests for a short list of assets, health and overview routes. It checks the Host and browser origin. Any local program with access to that port can still read the dashboard. Do not expose it through a tunnel, reverse proxy or shared machine.

The demo uses generated data. Configured mode can start the installed `codex` and `grok` programs found on your PATH. These programs inherit your environment and may contact their services. Only use trusted installations. Token Hub has no login form, model proxy, API key input or account rotation. Never put secrets into the configuration.

Treat the configuration and the entire history folder as private. Aliases, percentages and sampling times reveal activity. Current readings also include reset times. Old aliases may remain in history for up to 14 days of active sampling. Use demo mode on a separate port for screenshots. Check the **Demo data** label before sharing.

Report issues privately through [GitHub security advisories](https://github.com/kr4chinin/token-hub-oss/security/advisories/new) when available. Otherwise ask for a private channel in a public issue without including details. Use synthetic data in bug reports and exclude credentials, personal identifiers, raw CLI output and usage histories.
