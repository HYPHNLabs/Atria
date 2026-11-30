# Security policy

## Supported versions

Security fixes go into the latest release. The current release is `0.1.0`.

## Reporting a vulnerability

Don't put a vulnerability or real private data in a public issue. Use GitHub Private Vulnerability Reporting from the repository's Security tab. If that isn't available, email `contact@hyphnlabs.com` with the subject `Atria security report`. Include the affected step or command, the version or commit, preconditions, impact and a reproduction using a site you own or a synthetic fixture.

## What Atria does on your machine

- It runs locally as a Claude Code or Codex plugin. The bundled `atria` CLI needs Node 22+.
- The audit is read-only. It fetches a sample of public pages from the site you name.
- Later steps fetch the site's public pages, sitemaps and feeds, and write working files to `.atria/<host>/` in the current folder.
- The deploy step creates a private GitHub repository and a Cloudflare staging deployment hidden from search, each only after the owner says yes, using the owner's own `gh` and `wrangler` sign-ins.
- Secrets are set by the owner with `wrangler secret put` in their own terminal. The skills tell the agent never to ask for them in chat or write them to files.
- Atria never changes the live site or DNS. Launch is a guide the owner follows.
- Atria sends no telemetry and has no HYPHN Labs server in the loop.

## In scope

- A skill or the CLI writing secrets to chat, reports, git or the generated site.
- A step changing the live site, DNS or anything else without the owner's approval.
- Generated site code (Worker forms, redirects, headers) that exposes visitors or the owner to injection, open redirects or spam abuse.
- Content from a migrated site being able to make the agent run commands outside the skill's allowed scope.

## Out of scope

- Vulnerabilities in WordPress, Cloudflare, GitHub, Claude Code or Codex themselves. Report those to their owners.
- Running Atria against sites you don't own or have permission to work on.
