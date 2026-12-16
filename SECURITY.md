# Security and privacy

Token Hub is intended for a single user on a trusted computer. The HTTP server binds to IPv4 loopback and accepts GET requests for a short list of assets, health and overview routes. It checks the Host and browser origin. Any local program with access to that port can still read the dashboard. Do not expose it through a tunnel, reverse proxy or shared machine.

The demo uses generated data. Configured mode can start the installed `codex` and `grok` programs found on your PATH. These programs inherit your environment and may contact their services. Only use trusted installations. Token Hub has no login form, model proxy, API key input or account rotation. Never put secrets into the configuration.

The optional Claude Code status helper receives status JSON on stdin. It stores only numeric usage, reset times and the observation time under `~/.local/share/token-hub-oss/claude/`, using a hash of the alias as the file name. Cached windows stop counting at expiration. Files persist until overwritten or removed. After disconnecting the helper you may remove the corresponding cache. Keep any custom status-line script private.

The GitHub Pages demo contains only generated data and static assets. It makes no requests to a local Token Hub instance.

Treat the configuration and the entire history folder as private. Aliases, percentages and sampling times reveal activity. Current readings also include reset times. If you configure a monthly budget and spend, the local overview contains both numbers for the editor. History stores the normalized percentage and weight without those amounts. To keep amounts out of the dashboard, supply only `monthlyRemaining`.

The Providers editor generates a local download. It does not upload changes or write to your server configuration. Keep exported files private. Old aliases may remain in history for up to 14 days of active sampling. Use demo mode on a separate port for screenshots. Check the **Demo data** label before sharing.

Report issues privately through [GitHub security advisories](https://github.com/kr4chinin/token-hub-oss/security/advisories/new) when available. Otherwise ask for a private channel in a public issue without including details. Use synthetic data in bug reports and exclude credentials, personal identifiers, raw CLI output and usage histories.
