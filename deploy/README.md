# Deploying the Atria audit service

The hosted audit service (`packages/server`) runs on one small Linux VM and is reached only through a Cloudflare Tunnel. The VM accepts no inbound web traffic: `cloudflared` on the VM dials out to Cloudflare, and Cloudflare forwards requests for two hostnames to the service on `127.0.0.1:8787`.

```
ChatGPT / Codex / Claude ──► https://mcp.atria.hyphnlabs.com/mcp ─┐
                                                                  ├─► Cloudflare ══ tunnel ══► cloudflared ─► 127.0.0.1:8787 (atria-audit)
atria.hyphnlabs.com form ──► https://api.atria.hyphnlabs.com/... ─┘                            (on the VM; outbound only)
```

**Why two hostnames for one process.** The MCP URL stays short and permanent (`https://mcp.atria.hyphnlabs.com/mcp`); OpenAI's update flow cannot change an MCP URL later, so it should never move. The tunnel config forwards only MCP paths on the MCP host and only form/report paths on the API host, so Cloudflare rules for the public form (rate limiting, bot checks) never touch the MCP host, where a challenge page would break ChatGPT and Claude. One process keeps it to one queue, one store and one thing to update. A single hostname would also work; it just loses that separation.

What runs where:

| Piece | Where | Managed by |
|---|---|---|
| `atria-audit` (Node 22, `packages/server`) | `/opt/atria`, data in `/var/lib/atria` | systemd unit `atria-audit.service` |
| `cloudflared` | `/etc/cloudflared/` | systemd unit `cloudflared.service` |
| Settings and secrets | `/etc/atria/server.env` (root:atria, 0640) | edited by hand; never in git |
| Logs | journald, capped at 500 MB and 14 days | `deploy/journald-atria.conf` |

Steps marked **[You]** need the account owner (an account, a browser sign-in or a secret). Steps marked **[Agent]** can be run by an agent over SSH once step 3 is done. Assumes Ubuntu 24.04 on an Oracle Cloud Always Free Ampere A1 VM, and that the `hyphnlabs.com` zone is on the Cloudflare account.

## 1. Create the VM [You]

In the Oracle Cloud console, after the account is set up:

1. **Compute → Instances → Create instance.** Name: `atria-audit`.
2. **Image and shape:** image **Canonical Ubuntu 24.04** (the aarch64 build is picked automatically for an Ampere shape). Shape: **Ampere → VM.Standard.A1.Flex**, 2 OCPUs and 12 GB memory (half the Always Free allowance; plenty for one audit at a time).
   If it says "Out of capacity", try another availability domain or try again later; this is common for A1.
3. **Networking:** create a new virtual cloud network with a **public subnet**, and keep **Assign a public IPv4 address** on (the VM needs outbound internet; inbound stays closed in step 2).
4. **SSH keys:** upload your own public key (for example `~/.ssh/id_ed25519.pub`). Never share the private key, including with an agent.
5. **Boot volume:** the default (about 47 GB) is fine. Create.
6. Note the public IP address.

## 2. Close inbound ports [You]

The service never needs an inbound port. Only SSH stays open, and only for you.

1. **Networking → Virtual cloud networks → (your VCN) → Security → Default security list → Security rules**.
2. Edit the ingress rule for **TCP port 22**: change the source CIDR from `0.0.0.0/0` to your own IP address with `/32`. (Find it with `curl -s https://ifconfig.me` on your computer. If your IP changes, update this rule.)
3. Do **not** add rules for ports 80 or 443. Leave the egress rule (all traffic out) as it is: audits read websites on ports 80 and 443, and `cloudflared` connects out on port 7844.

The Ubuntu image also has its own host firewall (`iptables`) that allows only SSH inbound. Leave it.

Optional, later: SSH through Cloudflare Access instead, and then remove the port 22 rule completely.

## 3. Check SSH [You]

```bash
ssh ubuntu@<public-ip>
```

If that works, an agent session on your computer can run the **[Agent]** steps with the same command (it uses your SSH agent; it never sees the key).

## 4. Install the service [Agent]

On the VM:

```bash
sudo apt-get update && sudo apt-get full-upgrade -y
```

```bash
sudo git clone https://github.com/HYPHNLabs/Atria.git /opt/atria
```

```bash
sudo bash /opt/atria/deploy/install.sh
```

`install.sh` installs Node 22 (NodeSource), pnpm and `cloudflared` (Cloudflare's apt repository), creates the `atria` system user, installs the server's production dependencies (no browsers), installs the systemd unit and the journald limits, and copies `.env.example` to `/etc/atria/server.env`. It starts nothing. It is safe to run again.

Check DNS works the way the unit expects (the unit blocks the service from talking to link-local addresses such as `169.254.169.254`, so DNS must go through the local resolver):

```bash
grep nameserver /etc/resolv.conf
```

It should print `nameserver 127.0.0.53`. If it prints `169.254.169.254`, stop and fix that first (keep `systemd-resolved` as the resolver), or audits will fail with DNS errors.

Unattended security updates are on by default on Ubuntu; check with `systemctl status unattended-upgrades`.

## 5. Turnstile keys [You]

1. Cloudflare dashboard → **Turnstile → Add widget**. Name: `Atria audit form`. Hostname: `atria.hyphnlabs.com`. Mode: **Managed**. Create.
2. The **site key** goes into the website repository (the form widget). It is public.
3. The **secret key** goes on the VM only. In your own SSH session (not in a chat with an agent):

```bash
sudoedit /etc/atria/server.env
```

Set `TURNSTILE_SECRET_KEY=<secret key>` and save. Leave the other values as they are unless you want different limits.

## 6. Create the tunnel

**6a. Authorise cloudflared [You].** On the VM:

```bash
sudo cloudflared tunnel login
```

It prints a URL. Open it in your browser, sign in to Cloudflare, pick the **hyphnlabs.com** zone and authorise. This writes `/root/.cloudflared/cert.pem` on the VM.

**6b. Create, route and install [Agent].** On the VM:

```bash
sudo cloudflared tunnel create atria
```

Note the tunnel id it prints (a UUID), then, with that id in `ID`:

```bash
ID=<tunnel id>
sudo install -d -m 0755 /etc/cloudflared
sudo mv /root/.cloudflared/$ID.json /etc/cloudflared/$ID.json
sudo sed "s/TUNNEL_ID/$ID/g" /opt/atria/deploy/cloudflared-config.yml | sudo tee /etc/cloudflared/config.yml >/dev/null
sudo cloudflared tunnel route dns atria mcp.atria.hyphnlabs.com
sudo cloudflared tunnel route dns atria api.atria.hyphnlabs.com
sudo cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
sudo cloudflared tunnel --config /etc/cloudflared/config.yml ingress rule https://mcp.atria.hyphnlabs.com/mcp
sudo cloudflared service install
sudo systemctl enable --now cloudflared
```

`route dns` creates proxied CNAME records for both hostnames. `service install` runs `cloudflared` from `/etc/cloudflared/config.yml` under systemd, so it restarts on failure and on boot.

Then remove the account certificate, which is only needed to create tunnels, not to run one:

```bash
sudo rm /root/.cloudflared/cert.pem
```

## 7. Start and check [Agent]

```bash
sudo systemctl start atria-audit
```

```bash
curl -s http://127.0.0.1:8787/health
```

```bash
curl -s https://mcp.atria.hyphnlabs.com/health
```

```bash
curl -s https://api.atria.hyphnlabs.com/health
```

```bash
curl -s https://mcp.atria.hyphnlabs.com/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Each health check should print `{"ok":true,...}` and `tools/list` should list `audit_site`, `get_audit` and `readiness_checklist`. Also check:

- `https://mcp.atria.hyphnlabs.com/api/audit` and `https://api.atria.hyphnlabs.com/mcp` return 404 (each host only serves its own paths).
- An `audit_site` call for `http://169.254.169.254/` returns an error about a private address.
- One real audit, of a site the owner names, finishes and its report link opens with `noindex` in the page source.

`journalctl -u atria-audit -n 50` shows what happened.

## 8. Cloudflare settings for the two hostnames [You]

- **MCP host:** no challenge of any kind. ChatGPT and Claude call it from their servers and cannot solve a challenge. If Bot Fight Mode is on for the zone, test from ChatGPT and Claude after setup; if their calls fail, turn it off (the free plan cannot exempt one hostname). Anthropic's documented outbound range is `160.79.104.0/21` if an allow rule is needed.
- **API host (optional):** a rate-limiting rule (Security → WAF → Rate limiting rules; one rule is free), for example: hostname equals `api.atria.hyphnlabs.com` and URI path equals `/api/audit` and method `POST`, 5 requests per 10 seconds per IP, block for 10 seconds. The service has its own limits; this stops floods before they reach the VM.
- Leave caching off for both hosts (the service sends `no-store` where it matters).

## 9. Connect the website [You or an agent in the website repository]

The form posts to `https://api.atria.hyphnlabs.com/api/audit` and polls `https://api.atria.hyphnlabs.com/api/audit/<id>`. The exact contract is in [docs/hosted-service.md](../docs/hosted-service.md#website-api). The privacy page needs the additions listed there.

## Operating it

| Task | Command (on the VM) |
|---|---|
| Follow logs | `journalctl -u atria-audit -f` |
| Tunnel logs | `journalctl -u cloudflared -f` |
| Status | `systemctl status atria-audit cloudflared` |
| Update to latest `main` | `sudo bash /opt/atria/deploy/update.sh` |
| Update to a commit or tag | `sudo ATRIA_REF=<sha or tag> bash /opt/atria/deploy/update.sh` |
| Change a setting | `sudoedit /etc/atria/server.env`, then `sudo systemctl restart atria-audit` |
| Take the service offline | `sudo systemctl stop atria-audit` (Cloudflare then returns an error page) |

**Updates.** `update.sh` checks out the new code, installs production dependencies from the lockfile, reinstalls the unit file, restarts and waits for `/health`. If the new version is not healthy within 20 seconds it rolls back to the previous commit and exits with an error. Restarting marks any audit that was running as failed ("interrupted"); queued ones are lost, so update when the queue is empty (`curl -s localhost:8787/health`).

**Restarts.** systemd restarts the service 5 seconds after any crash, and both units start on boot.

**Logs.** One JSON line per event: audit id, the audited site's host name, timings, request counts and error codes. No visitor IPs, tokens, secrets or request bodies are logged. journald keeps at most 500 MB or 14 days.

**Data.** `/var/lib/atria/audits/<id>/` holds `meta.json` and `report.html`. Records are deleted 30 days after they were requested (`REPORT_RETENTION_DAYS`), checked hourly. Nothing needs backing up: losing the folder only loses old reports.

**Second network wall.** Besides the service's own SSRF guard, the systemd unit forbids the process from opening connections to private ranges, link-local addresses (including the `169.254.169.254` metadata service) and multicast (`IPAddressDeny`), so a bug in the guard still cannot reach them.
