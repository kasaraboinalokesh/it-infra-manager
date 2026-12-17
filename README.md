<p align="center"><img src="public/logo.svg" width="84" alt="IIM logo"></p>

<h1 align="center">IIM &ndash; IT Infra Manager</h1>
<p align="center">Self-hosted, multi-client console for IT assets and endpoints, with a REST API, webhooks and agents that keep the inventory up to date by themselves.</p>

![Common dashboard](docs/screenshots/dashboard.png)

## What it does
- **Multi-tenant**: a separate console per client plus a **common dashboard** across all clients.
- **Per-client permissions**: each person gets *No access*, *User (view only)* or *Admin (can edit)* per client. Super admins manage everything.
- **Health dots** on every asset: red = outdated (end-of-support OS, expired support or licence, old firmware), amber = needs attention (no security agent, support or warranty ending, not seen for 30+ days, details missing), grey = retired.
- **Access monitor**: admins see how many people have access and who is signed in right now, get a notification bell for security alerts, and can give someone a read-only *monitor* permission. Full sign-in and admin audit log.
- **Password vault**: admins save credentials per client, choose exactly who may see each one, passwords are encrypted on the server, and every reveal is logged.
- **Stays up to date automatically**: REST API with per-client **API keys**, bulk `ingest` endpoint, and ready-made **Windows, Linux and Wazuh** scripts.
- **Webhooks** to chat tools or your own systems when assets become outdated or a sync finishes (Slack/Teams-style text or signed JSON).
- **Excel import** that understands multi-tab workbooks; safe to re-import.
- **Version history and activity log**: every change records who, when and why (including changes made by API keys).
- **Reports**: one-click executive summary (print or save as PDF) and CSV/Excel export.
- Lifecycle fields: status (Active / Spare / In repair / Retired), purchase date, warranty expiry, tags.
- Light/dark mode, installable as an app, runs on one Node.js process with a single SQLite file.

| Per-client console | Integrations: API keys and webhooks |
|---|---|
| ![Client inventory](docs/screenshots/client-inventory.png) | ![Integrations](docs/screenshots/integrations.png) |
| **Access per person** | **Executive report** |
| ![Permissions](docs/screenshots/permissions.png) | ![Report](docs/screenshots/report.png) |
| **Access monitor** | **Admin notification** |
| ![Access monitor](docs/screenshots/access-monitor.png) | ![Notification](docs/screenshots/access-notification.png) |

## Quick start
Needs [Node.js](https://nodejs.org) **22 or newer** (or Docker). No settings file is needed.
```bash
npm install --omit=dev
npm start                   # Windows: just double-click start.bat
```
Open <http://localhost:3000>. The first time, IIM shows a **Create your admin account** screen: enter your name, email and a password (8+ characters). Docker: `docker compose up -d --build`.

If you open the setup screen from a *different* computer than the server, enter the 6-digit setup code shown in the server window (this stops a stranger on your network from claiming the admin account first).

First use: **Clients** tab &rarr; create clients &rarr; pick a client &rarr; **Import / Export** &rarr; upload its Excel &rarr; **Users** tab &rarr; add people and **Manage access**. Pick *All clients* in the selector for the common dashboard.

## Keep the inventory updated automatically
1. Pick a client, open **Integrations**, and create an API key (*Read + write* for agents, *Read only* for reports).
2. Run an agent on a schedule (scripts are downloadable from the Integrations tab and live in `public/integrations/`):

| Script | Use |
|---|---|
| `windows-agent.ps1 -Server https://iim.example.com -Key iim_xxx` | Windows PCs and servers (Task Scheduler / GPO / RMM) |
| `linux-agent.sh https://iim.example.com iim_xxx` | Linux servers (cron) |
| `wazuh-sync.py --iim ... --iim-key ... --wazuh https://wazuh:55000 --user ... --password ...` | Pulls agents from Wazuh: marks agent installed, last seen, and adds systems that are missing from the inventory |

Agents set *Last Seen*; assets not seen for 30+ days turn amber. Repeated runs do not flood the history: only real changes are logged.

## Access monitor
Super admins always see it; they can also give any person the read-only **Access monitor** permission (Users tab &rarr; Manage access &rarr; *Can monitor access*), for example for an IT manager or auditor who should watch access but not change anything.
- **Header chip and bell**: "4 online &middot; 5 with access" is always visible to admins and monitors. The bell shows unread security alerts (failed sign-ins, people added or removed, permission or client-access changes, suspensions, password resets, API keys created or revoked) and who is signed in now. *Mark all read* clears the badge per person.
- **Access tab**: people with access (role, clients, last sign-in, online status), signed-in sessions (device, IP, last active) and a searchable sign-in and access log.
- **Admin actions** (super admins only): sign a person out of all devices or end one session, suspend or restore a person. Suspending ends their sessions at once.
- *Online* means active in the last 5 minutes. Passwords are never written to the log, only the email that was tried and why it failed.
- Changing your own password ends your other sessions; an admin password reset ends all of that person's sessions. After upgrading to this version everyone signs in once more.
- Behind a reverse proxy set `TRUST_PROXY=true` so the log records real visitor IPs.

## Password vault
Open the **Vault** tab. Client admins (and super admins) can add credentials for their client: title, username, URL, a linked asset, the password (with a built-in generator) and notes.
- **Who can see it**: the creator and super admins, plus the people of that client you tick. Everyone else does not even see that it exists.
- **Encrypted**: passwords and notes are stored with AES-256-GCM. The list never contains passwords; a password is only returned when someone clicks **Reveal**, which hides again after 30 seconds. Vault data is not included in the JSON backup.
- **Audit trail**: each credential has an access log (created, revealed by whom and when, password changed, sharing changed).
- **Key**: set `VAULT_KEY` in `.env` (a long random phrase) *before* saving passwords, or leave it empty and a key file is created in `data/` (back up the whole `data/` folder, including `.vaultkey`). If the key is lost or changed, saved passwords cannot be recovered.
- Removing a person from a client removes their access to that client's credentials immediately.

## REST API (v1)
Authenticate with `Authorization: Bearer <key>` (or `X-API-Key`). A key only ever sees **its own client**. Limit: 600 requests/minute/key.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/me` | Which client and access level this key has |
| GET | `/api/v1/summary` | Counts: total, outdated, attention, healthy, retired, by type |
| GET | `/api/v1/assets` | Filters: `type`, `health` (red/amber/green/gray), `q`, `updated_since`, `limit`, `offset` |
| GET | `/api/v1/assets/{id}` | Includes change history |
| POST | `/api/v1/assets` | Create one asset (`name` required) |
| PUT / PATCH | `/api/v1/assets/{id}` | Update fields you send |
| DELETE | `/api/v1/assets/{id}` | Needs a read+write key |
| POST | `/api/v1/ingest` | Bulk upsert: `{"match":"name"\|"serial"\|"ip"\|"fqdn","createMissing":true,"assets":[{...}]}` |

```bash
curl -H "Authorization: Bearer $KEY" "https://iim.example.com/api/v1/assets?health=red"
curl -X POST https://iim.example.com/api/v1/ingest -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"match":"name","assets":[{"name":"SRV-01","type":"Server","ip":"10.0.0.5","os":"Windows Server 2022 Standard","osVer":"21H2"}]}'
```
Asset fields: `name, type (Server|Endpoint|Firewall|Mobile|Storage / Other|License), fqdn, ip, os, osVer, crit, avail, role, risk, agent, location, model, serial, expiry, fw, fwAvail, owner, admin, links, lastSeen, status, purchased, warranty, tags, notes`.

**Webhook events**: `asset.outdated`, `inventory.synced`, `asset.created`, `asset.updated`, `asset.deleted`. JSON payloads carry the client, asset, health and reasons; if a secret is set, `X-IIM-Signature: sha256=<hmac>` signs the body. Bulk imports and ingests send one `inventory.synced` summary instead of one message per asset.

## Configuration (`.env`)
| Variable | Meaning |
|---|---|
| `PORT` | Port (default 3000) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Optional: create the first super admin from the settings file instead of the browser setup screen (used on first start only) |
| `ALLOWED_EMAIL_DOMAIN` | Optional: only allow adding people with this email domain |
| `COOKIE_SECURE` | `true` when served over HTTPS |
| `DATA_DIR` | Database folder (default `./data`) |
| `TRUST_PROXY` | `true` when behind a reverse proxy, so sign-in logs show real IP addresses |
| `VAULT_KEY` | Optional passphrase that encrypts vault passwords (otherwise a key file is created in `data/`) |

## How IIM compares
| | IIM | Snipe-IT | GLPI | NetBox | Lansweeper / RMM tools |
|---|---|---|---|---|---|
| Install effort | Single Node process, SQLite | PHP + MySQL | PHP + MySQL | Python + PostgreSQL + Redis | Commercial / hosted |
| Multi-client (MSP) dashboard with per-client roles | Built in | Companies feature | Entities | Tenants | Varies by product |
| Outdated / end-of-support flagging | Built in | No | Plugins | No | Yes |
| Excel-first onboarding | Yes | CSV import | CSV import | CSV import | Auto-discovery |
| REST API + webhooks | Yes | Yes | Yes | Yes | Yes |
| Network auto-discovery | **No** (agents and API instead) | No | Agent plugin | No | **Yes** |
| Ticketing / ITSM | **No** | No | **Yes** | No | Some |
| SSO / 2FA | **Not yet** | Yes | Yes | Yes | Yes |

This table is a general-knowledge summary; check each product's current documentation before deciding.

## Troubleshooting sign-in
- **"Wrong email or password"** on a new install: use the account you created on the setup screen. Settings are only read when IIM starts, and the first admin is created only once, so editing `.env` later does not change an existing admin.
- Settings file names: IIM reads `.env` (or `IIM.env`). It is optional.
- **Forgot the admin password**: stop the server, put `reset-password.js` next to `server.js`, and run `node reset-password.js you@example.com NewPassword123`. It resets that account (or creates it as a super admin) without touching any data.
- **Start over with no data kept**: stop the server and delete the `data` folder; the setup screen appears again.

## Security notes
Never commit `.env` or `data/` (the vault key file lives there). Serve over HTTPS and keep it on your network or VPN. Passwords use bcrypt, sign-in is rate limited, API keys are stored only as hashes and shown once. Back up `data/` regularly.

## Layout
`server.js` (API + permissions + webhooks) &middot; `public/` (front end, shared `health.js`, integration scripts) &middot; `desktop/` (Electron wrapper) &middot; `.github/` (installer build workflow) &middot; `docs/` (screenshots; fictional demo data).

## Roadmap
Single sign-on and two-factor sign-in, e-mail alerts, scheduled reports, custom fields, QR labels.

## License
[MIT](LICENSE). The bundled `public/xlsx.full.min.js` (SheetJS) keeps its own Apache-2.0 licence.
