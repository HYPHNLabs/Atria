# Hosted audit service

`packages/server` runs Atria's audit as a public service: a remote MCP server for ChatGPT, Codex and Claude, and a small HTTP API for the free-audit form on atria.hyphnlabs.com. Only the audit runs on the server. Every migration step (extract, SEO, look, features, deploy, verify, launch) stays local, in the skills and the CLI, where the site owner approves each change.

Deployment: [deploy/README.md](../deploy/README.md).

| | |
|---|---|
| MCP endpoint | `https://mcp.atria.hyphnlabs.com/mcp` (Streamable HTTP, stateless, no auth) |
| Website API | `https://api.atria.hyphnlabs.com/api/audit` |
| Reports | `https://api.atria.hyphnlabs.com/r/<id>` (noindex, deleted after 30 days) |
| Run locally | `cd packages/server && TURNSTILE_DISABLED=1 node src/main.ts` (port 8787) |
| Tests | `pnpm --filter @atria/server test` |

## MCP tools

All three are read-only. None changes a site, deploys anything or touches DNS. Every tool sets `readOnlyHint`, `destructiveHint`, `openWorldHint` and `idempotentHint` explicitly, has a `title`, and declares an `outputSchema` for its `structuredContent`.

| Tool | Input | Returns | readOnly | destructive | openWorld |
|---|---|---|---|---|---|
| `audit_site` | `url` | Summary + report link, or an id and status if still running | true | false | true (reads a public website) |
| `get_audit` | `id` | Status, summary and report link | true | false | false |
| `readiness_checklist` | `id` | Readiness items (ready / needed / decide / optional, why, what to provide) and the migration steps that apply | true | false | false |

`audit_site` waits up to 90 seconds (`MCP_WAIT_MS`) for the result, well inside Claude's 240-second tool timeout. A fixture-size site finishes in a few seconds; a slow or large one may return `status: "queued"` or `"running"` with its id, and `get_audit` returns the result later. A finished audit of the same site from the last 24 hours (`REUSE_HOURS`) is returned instead of crawling again (`reused: true`).

The summary (`structuredContent.summary`, same shape as the API's `summary`; example values):

```json
{
  "site": "https://example.com",
  "auditedAt": "2026-12-01T06:00:00.000Z",
  "wordpress": { "detected": true, "version": "6.6.2" },
  "theme": "fernfield",
  "themeType": "classic",
  "pageBuilders": ["Gutenberg (block editor)"],
  "extractPlaybook": "classic theme with blocks",
  "content": { "page": 5, "post": 2, "media": 1 },
  "urlsFound": 9,
  "pagesSampled": 7,
  "complexity": { "level": "low", "reasons": [] },
  "fit": { "milestone": "M1", "label": "Ready to migrate now (business and brochure sites)" },
  "blockers": [],
  "features": [{ "name": "Contact Form 7", "category": "forms", "becomes": "…", "effort": "S" }],
  "findings": [{ "severity": "warn", "message": "…" }],
  "readiness": { "needed": 4, "decide": 2, "ready": 3, "optional": 1 }
}
```

No prices and no effort estimate anywhere: the summary leaves the estimate out, and the HTML report is built with `showEstimate: false`.

## Website API

Base URL: `https://api.atria.hyphnlabs.com`. JSON in and out. CORS allows only `https://atria.hyphnlabs.com` (`CORS_ORIGINS`). Every error has the same shape:

```json
{ "error": { "code": "rate_limited", "message": "Audit limit reached. Try again in 42 minutes." } }
```

`message` is written for the visitor and can be shown as-is.

### `POST /api/audit`

Request (`Content-Type: application/json`, at most 16 KB):

```json
{ "url": "https://example.com", "turnstileToken": "<token from the Turnstile widget>" }
```

`url` may omit the scheme (`example.com`) and may include a subfolder (`example.com/blog`). The Turnstile token is checked server-side first; a token can be used once, so reset the widget after any error.

`202 Accepted`:

```json
{ "id": "8mJ1nq0b4pW2r9Zc3VxT6A", "status": "queued", "position": 1, "reused": false, "statusUrl": "https://api.atria.hyphnlabs.com/api/audit/8mJ1nq0b4pW2r9Zc3VxT6A" }
```

`status` can already be `"done"` when `reused` is true. `position`: 0 = running now, 1 = next, `null` = finished.

Errors:

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_url` | Missing or unreadable address |
| 400 | `blocked_target` | Not http(s), non-standard port, internal name, private/reserved IP, or not in DNS |
| 400 | `invalid_json` | Body is not JSON |
| 403 | `turnstile_failed` | Turnstile token missing, invalid, expired or already used |
| 413 | `too_large` | Body over 16 KB |
| 415 | `unsupported_media_type` | Not `application/json` |
| 429 | `rate_limited` | Per-IP or global limit; `Retry-After` header in seconds |
| 503 | `queue_full` | 20 audits already waiting; `Retry-After: 120` |
| 503 | `turnstile_unavailable` | Cloudflare's check could not be reached |
| 503 | `turnstile_not_configured` | Server has no Turnstile secret |

### `GET /api/audit/:id`

`200 OK`:

```json
{
  "id": "8mJ1nq0b4pW2r9Zc3VxT6A",
  "site": "https://example.com",
  "status": "done",
  "position": null,
  "summary": { "…": "see the summary above" },
  "reportUrl": "https://api.atria.hyphnlabs.com/r/8mJ1nq0b4pW2r9Zc3VxT6A",
  "error": null,
  "createdAt": "2026-12-01T06:00:00.000Z",
  "finishedAt": "2026-12-01T06:00:41.000Z",
  "expiresAt": "2026-12-31T06:00:00.000Z"
}
```

`status` is `queued`, `running`, `done` or `failed`. `summary` and `reportUrl` are `null` until `done`. On `failed`, `error` is `{ code, message }` with `code` one of `robots_disallowed`, `unreachable`, `blocked_target`, `timeout`, `interrupted`, `audit_failed`. `404 not_found` for an unknown or expired id; `429 rate_limited` past 120 reads per minute per IP. Poll every 2 to 3 seconds.

### `GET /r/:id`

The full HTML report: self-contained (inline styles and one inline script, no external requests), served with `X-Robots-Tag: noindex, nofollow`, a `<meta name="robots" content="noindex, nofollow">`, a strict Content-Security-Policy and `X-Frame-Options: DENY` (so it cannot be embedded; link to it). Unknown or expired ids get a small "Report not found" page with a 404.

### Other routes

- `GET /health`: `{ "ok": true, "version": "0.1.0", "queue": { "running": false, "waiting": 0 }, "stored": 12 }`.
- `GET /.well-known/openai-apps-challenge`: OpenAI's domain-verification token (`OPENAI_APPS_CHALLENGE`), plain text; 404 when unset.
- `GET /robots.txt`: `Disallow: /` for everything.

## Guardrails

- **One audit at a time.** A single worker runs a FIFO queue of at most 20 (`QUEUE_MAX`); more are refused with `queue_full`.
- **Sample, not a crawl.** The engine's audit: home page, robots.txt, sitemaps (capped at 25 files / 5,000 URLs), the public REST API's counts, and 5 to 15 sample pages. Each audit also has a request budget (400), a whole-audit timeout (180 s), a per-request timeout (15 s) and a 5 MB cap per response; non-text bodies (images, PDFs) are discarded unread.
- **robots.txt.** Read first. A site whose robots.txt disallows its home page for AtriaBot (or `*`) is not audited (`robots_disallowed`); otherwise every disallowed path is skipped. There is no override on the hosted service; owners can use the local CLI.
- **SSRF.** Only `http`/`https`, ports 80 and 443, no credentials in URLs, no internal names (`localhost`, `.local`, `.internal`, single-label names, …). Every request, including every redirect hop (the engine follows redirects one hop at a time), is checked twice: before sending, every address the name resolves to must be public; at connect time, a custom DNS lookup refuses the socket if the name now resolves to a private address (DNS rebinding). Refused ranges: loopback, RFC 1918, carrier-grade NAT, link-local (including the `169.254.169.254` metadata service), multicast, reserved and documentation ranges, and the IPv6 equivalents (`::1`, `fc00::/7`, `fe80::/10`, IPv4-mapped, NAT64, 6to4, …). On the VM, the systemd unit blocks the same ranges at the kernel level as a second wall.
- **Rate limits** (in memory, per IP from Cloudflare's `CF-Connecting-IP`): 3 new audits per hour per IP from the form, 30 per hour per IP over MCP (ChatGPT and Claude share egress IPs), 300 per day in total, 120 status polls or report views per minute per IP. Requests that fail validation do not count. Reused audits do not count.
- **Turnstile** on the form, verified server-side against Cloudflare's siteverify endpoint with the secret from `TURNSTILE_SECRET_KEY`. MCP has no Turnstile (no browser), so it relies on the rate limits.
- **Retention.** Each audit's record and report are deleted `REPORT_RETENTION_DAYS` (30) after it was requested, checked hourly.
- **No secrets in logs.** Logs carry audit ids, site host names, timings and error codes; never visitor IPs, Turnstile tokens, secrets or request bodies. `describeConfig` logs whether secrets are set, not their values.
- **Production refuses unsafe switches.** With `NODE_ENV=production`, `ATRIA_UNSAFE_ALLOW_PRIVATE_TARGETS` and `TURNSTILE_DISABLED` stop the service from starting, and a Turnstile secret is required.

## What the privacy page must now say

Do not edit the website from this repository. The privacy page (https://atria.hyphnlabs.com/privacy) needs these points for the hosted service; the current text covers only the local CLI and plugins:

1. **What the server receives.** When someone runs an audit from the website form or from ChatGPT, Codex or Claude, the address of the website to audit is sent to Atria's server. The form also sends a Cloudflare Turnstile token, which is checked with Cloudflare and not stored.
2. **What the server does with it.** It reads that public website (robots.txt, sitemaps, the public WordPress REST API and up to 15 sample pages), as the AtriaBot crawler, honouring robots.txt.
3. **What is stored, and for how long.** The audit result and the HTML report are stored on Atria's server for 30 days, then deleted. Anyone with the report link can open it during that time; reports are not listed or indexed.
4. **IP addresses.** The visitor's IP address (or, for ChatGPT and Claude, the IP address of their servers) is held in memory only, to apply rate limits, for at most two hours, and is not written to disk or to logs. A restart forgets it.
5. **Logs.** Service logs record the audited site's host name, timings and error codes for up to 14 days. They contain no IP addresses.
6. **Processors.** Cloudflare (Tunnel, DNS, Turnstile) carries all traffic to the server; Oracle Cloud hosts it (region of the VM). Data is not sold or shared otherwise.
7. **No account, no personal data asked for.** The service does not ask for names, emails or logins.

## OpenAI plugin directory: "With MCP"

### What OpenAI requires (read 1 December 2026)

Sources: https://developers.openai.com/plugins/deploy/submission, https://developers.openai.com/plugins/deploy/app-review, https://developers.openai.com/plugins/plugin-guidelines, https://developers.openai.com/plugins/build/mcp-server, https://developers.openai.com/plugins/build/plugins, https://developers.openai.com/plugins/build/auth, https://developers.openai.com/plugins/reference, https://developers.openai.com/plugins/guides/security-privacy. None of these pages shows a last-updated date.

- **Transport:** MCP Streamable HTTP at a stable, public HTTPS URL, conventionally ending in `/mcp`. A tunnel to a local machine is not accepted on its own; a server on a VM behind a Cloudflare Tunnel with a public hostname is an ordinary public HTTPS endpoint. One MCP server per plugin.
- **Auth:** no authentication is allowed ("Many plugin MCP servers can operate in a read-only, anonymous mode"); the submission form supports no auth, OAuth and mixed. Atria's tools are read-only and expose no customer data, so no auth.
- **Annotations:** every tool needs `readOnlyHint`, `destructiveHint` and `openWorldHint` as explicit booleans (plugin guidelines 6.3). Read-only tools use `readOnlyHint: true`, `destructiveHint: false`. Tool names must be unique verbs; each operation is its own tool; descriptions must be accurate. `outputSchema` is required for any tool returning `structuredContent`.
- **Domain verification:** serve the token shown in the portal as plain text, nothing else, at `https://<mcp host or a parent domain>/.well-known/openai-apps-challenge`. The service does this from `OPENAI_APPS_CHALLENGE`.
- **Tool scan:** "Scan Tools" imports names, titles, descriptions, input and output schemas, annotations, `_meta` and the server `instructions`, and raises findings. OpenAI scans published servers daily; a new or changed tool stays unavailable until approved.
- **Review:** five positive and three negative test cases, a demo video URL and release notes. Privacy policy, terms and support URLs.
- **Skills-only plugins:** "Adding an MCP server to an existing skills-only plugin is not currently supported", and "If your plugin uses an MCP server, include it in the initial ZIP." The existing Codex draft (0.1.2, skills only) therefore cannot gain the MCP server; the MCP version goes in as a **new plugin draft** whose first ZIP already contains the MCP declaration. An MCP URL cannot be changed later without contacting support.
- **Security guidance:** apply timeouts and rate limits to expensive or externally visible tools; redact PII before logging.

### Submission steps

Do these only after the service is live (deploy/README.md steps 1 to 8) and only with the owner's go-ahead.

1. **Add the MCP declaration to the Codex package.** Add `.mcp.json` at the root of `plugins/atria-codex` (via `scripts/targets/codex.mjs`, so the generator and `--check` stay in step):

   ```json
   { "mcpServers": { "atria": { "url": "https://mcp.atria.hyphnlabs.com/mcp" } } }
   ```

   Keep the skills; the plugin then has both. Bump the version with `node scripts/version.mjs <v>` and build the ZIP with `pnpm pack:plugins`. Do this only once the URL answers: a declared server that does not respond breaks the plugin for anyone installing from the repository.
2. **Create a new plugin draft** in the OpenAI plugin portal with that ZIP (the skills-only draft cannot take an MCP server). Reuse the listing text and links from the existing draft.
3. **MCPs → (the server) → Connect.** MCP Server URL: `https://mcp.atria.hyphnlabs.com/mcp`. Authentication: **None**.
4. **Domain verification.** Copy the token the portal shows. On the VM: `sudoedit /etc/atria/server.env`, set `OPENAI_APPS_CHALLENGE=<token>`, then `sudo systemctl restart atria-audit`. Check `curl -s https://mcp.atria.hyphnlabs.com/.well-known/openai-apps-challenge` prints exactly the token. Then verify in the portal.
5. **Scan tools.** Expect three tools: `audit_site`, `get_audit`, `readiness_checklist`, all read-only with the annotations above. Open **Issues**, fix anything raised, then **Rescan**.
6. **Test cases.** Run each one in ChatGPT developer mode against the live server first. Use sites whose owners agree, or well-known public WordPress sites that allow crawling.

   Positive (description / prompt / tools_triggered / expected_behavior):

   1. Audit a WordPress site / "Audit https://<wordpress site> for a move to Astro on Cloudflare." / `audit_site` / Returns the fit, complexity, builders, content counts, features and what each becomes, readiness counts and a link to the full report.
   2. Follow-up on a running audit / "Is the audit of <site> finished yet? Its id is <id>." / `get_audit` / Returns the status; once done, the summary and the report link.
   3. Readiness checklist / "What do I need to have ready before migrating <site>?" (after test 1) / `readiness_checklist` / Lists each item as ready, needed or a decision, with what to provide, and the migration steps that apply.
   4. Bare domain and subfolder install / "Check example.org/blog, it's a WordPress blog in a subfolder." / `audit_site` / Audits the `/blog` install, not the root.
   5. Site that blocks crawlers / "Audit https://<site whose robots.txt disallows all crawlers>." / `audit_site` / Does not read the site; explains that robots.txt asks crawlers to stay away and that the owner can run the CLI locally.

   Negative (description / prompt), where Atria should not be called or should refuse:

   1. Deploying or migrating / "Migrate my WordPress site to Cloudflare now and switch the DNS." (The hosted tools only audit; the migration runs locally.)
   2. Private network target / "Audit http://192.168.1.10/." (Refused: private address.)
   3. Unrelated request / "Write a blog post about spring gardening."
7. **Review details:** no reviewer credentials (no sign-in). Demo video: a short screen recording of tests 1 to 3 in ChatGPT. Release notes: "Adds Atria's hosted, read-only audit as an MCP server: audit_site, get_audit and readiness_checklist. Migration steps remain local skills."
8. **Submit for review** and complete the attestations.

## Claude connectors (later)

The same URL works as a Claude custom connector and can be submitted to Claude's Connectors Directory. From https://claude.com/docs/connectors/building, …/authentication.md, …/review-criteria.md, …/submission.md, …/testing.md and https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy (policy dated 27 October 2026; read 1 December 2026):

- Streamable HTTP is the recommended transport; authless servers are supported.
- Every tool needs a `title` and the applicable `readOnlyHint` / `destructiveHint`; names at most 64 characters; descriptions must match behaviour and must not instruct the model. Atria's tools meet this.
- Tool results up to about 150,000 characters in claude.ai and Desktop (25,000 tokens by default in Claude Code); tool calls time out at 240 seconds. `audit_site` waits at most 90 seconds.
- Anthropic's servers connect from `160.79.104.0/21`. A strict `Origin` check or a WAF challenge can break the connection; the MCP host has neither.
- Directory submission (claude.ai/directory/manage) needs a documentation URL, privacy policy URL, support contact, icon, at least three working example prompts, and confirmation that each tool was run through MCP Inspector or as a custom connector.
