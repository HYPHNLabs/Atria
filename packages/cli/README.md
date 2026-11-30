# @hyphnlabs/atria

The command-line engine behind [Atria](https://atria.hyphnlabs.com), the Claude Code and Codex plugin that audits a WordPress site and migrates it to Astro on Cloudflare one step at a time.

Most people never run this directly: the Atria plugin calls it for each step. To run it yourself you need Node.js 22 or newer.

```bash
npx -y @hyphnlabs/atria audit https://example.com
```

```bash
npx -y @hyphnlabs/atria --help
```

Reports and working files go to `.atria/<host>/` in the current folder (or `$ATRIA_HOME`). Only audit or migrate sites you own or have permission to work on.

The look and verify steps take screenshots with a headless browser. That is a one-time, optional setup (Playwright and Chromium, about 150 MB); the CLI prints the exact command the first time a step needs it.

The package has no runtime dependencies. It is a single bundled file plus the Astro site template that the build step starts from.

Source, issues and the plugins: https://github.com/HYPHNLabs/Atria. Licensed under Apache-2.0 (see LICENSE and NOTICE).
