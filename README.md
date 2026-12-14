# Google Apps Script Studio

A browser-based project manager and code editor for Google Apps Script, with a Cloudflare Workers + D1 deployment and an optional Docker/Node.js backend.

## Features

- Multi-file Apps Script editor, project settings and deployment manager.
- Version history, draft recovery, diff tools and backups.
- Google OAuth sign-in; each account's Apps Script access is scoped to its own Google identity.
- Optional Google Drive project discovery, separately authorized by the user.
- Cloudflare Workers + D1 deployment; Docker mode remains available.

## Repository and image naming

The GitHub repository is named **Google-Apps-Script-Studio**. The Cloudflare Worker and D1 database intentionally retain the stable resource name `gas-studio`; do not rename those Cloudflare resources as part of a GitHub repository rename. The Docker workflow publishes the canonical image `ghcr.io/permatane/google-apps-script-studio:latest` and continues publishing the legacy `ghcr.io/permatane/gas-studio:latest` tag for existing deployments during the transition.

## Cloudflare deployment

1. Enable the Google Apps Script API in the Google Cloud project used for OAuth. Create a Google OAuth Web application client.
2. Create the D1 database and configure its actual `database_id` in `wrangler.toml`. Do not commit credentials or local environment files.
3. Install dependencies and apply **all** migrations before deploying:
   ```sh
   npm install
   npx wrangler login
   npx wrangler d1 migrations apply gas-studio --remote
   ```
4. Configure Worker secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `SESSION_SECRET` (use a cryptographically random value with at least 32 characters). Configure `BASE_URL` as the exact HTTPS origin, without a trailing slash, and register `BASE_URL/auth/callback` in Google OAuth redirect URIs.
5. Set `ALLOWED_EMAIL` only when deliberately restricting a private instance to one Google email address. Leave it unset only when you intend to allow any eligible Google account to sign in.
6. Deploy with `npm run cf:deploy`, or connect the repository to Cloudflare Workers Builds using `npm run build:assets` as the build command and `npx wrangler deploy` as the deploy command.
7. Open the Worker URL and connect Google.

Never put OAuth credentials, refresh tokens, `SESSION_SECRET`, Cloudflare API tokens, or personal user data in source code, Git history, issue reports, or screenshots.

### Rate limits

The Worker uses the D1 `rate_limits` table (migration `0002_rate_limits.sql`) to enforce baseline limits:

| Scope | Limit |
|---|---:|
| Login per source IP | 8 requests / minute |
| Discovery authorization per source IP | 8 requests / minute |
| OAuth callback per source IP | 20 requests / minute |
| API per source IP | 240 requests / minute |
| API per signed-in session | 120 requests / minute |
| Mutating API calls per signed-in session | 30 requests / minute |

Rate-limit identities are SHA-256 hashed before storage; raw IP addresses and session IDs are not written to the rate-limit table. A blocked request receives HTTP 429 and a `Retry-After` header. These are abuse-prevention defaults, not a guarantee against distributed attacks. For a public production service, also configure Cloudflare WAF/rate-limiting rules, monitor D1/Workers usage, and set account billing/usage alerts where available.

### OAuth and Drive discovery

Normal sign-in requests Apps Script project/deployment permissions. Auto Discovery is optional and requests the additional `drive.metadata.readonly` scope only after the user opts in. Google classifies this Drive scope as restricted; a public service may need Google OAuth verification and additional security assessment. Review the current Google verification requirements before inviting public users. Testing-mode OAuth refresh tokens may expire after seven days.

## Docker / Node.js deployment

Copy `.env.example` to `.env`, set the OAuth credentials, a random `SESSION_SECRET` of at least 32 characters, and the exact public `BASE_URL`. Use HTTPS in production.

The Docker backend includes security headers and process-local request throttling. Its in-memory limiter resets on process restart and is not shared across multiple instances; put a reverse proxy/WAF in front of a public multi-instance deployment or use the Cloudflare Worker backend. Docker backup ZIP files are stored locally under `backups/`; protect the host and backup volume because those ZIP files are not application-encrypted.

## Data protection notes

- On Workers, OAuth tokens and new D1 backup chunks are encrypted with AES-GCM using a key derived from `SESSION_SECRET`.
- Keep `SESSION_SECRET` private and backed up securely. Rotating or losing it makes existing encrypted sessions and newly encrypted backup chunks unreadable.
- Older backup chunks created before encrypted-backup support may be stored in the legacy plaintext format.
- Backups contain application source and configuration. Restrict D1 access and treat backups as sensitive code.
- Google API access remains subject to the user's OAuth grants, Google quotas and Apps Script API permissions.
- Google Apps Script API does not provide an atomic compare-and-swap write; external concurrent edits can still race with a save.

## Development and tests

```sh
npm install
npm test
npm run cf:check
```

Pull requests run the test/build workflow and secret scanning. Dependabot checks npm dependencies and GitHub Actions weekly. CodeQL analysis is enabled when the repository is public.

## Open-source contributions

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), and [LICENSE](LICENSE). Please report vulnerabilities privately rather than opening a public issue.

### GitHub Actions production deployment

The repository includes a gated workflow at `.github/workflows/deploy-cloudflare.yml`. To enable it:

1. In **Settings → Secrets and variables → Actions → Secrets**, add `CLOUDFLARE_API_TOKEN`. Use a Cloudflare API token scoped to this account with **Workers Scripts:Edit** and **D1:Edit** permissions. Never commit the token or paste it into issues or chat.
2. In **Settings → Secrets and variables → Actions → Variables**, set `CLOUDFLARE_DEPLOY_ENABLED` to `true`.
3. The workflow runs tests and a Worker dry run, applies D1 migrations, then deploys the Worker and static assets. With the variable unset or not equal to `true`, pushes to `main` do not deploy. You can also run the workflow manually from the Actions tab; manual runs require the secret.
4. The Wrangler D1 binding uses the production database ID and a separate `preview_database_id` for isolated previews. Do not replace either ID with a different database without reviewing the intended environment.

Protect the `production` GitHub Actions environment and `main` branch in repository settings before enabling automatic deployment. Production migration/deployment should be preceded by a current D1 export backup and a staging check.
