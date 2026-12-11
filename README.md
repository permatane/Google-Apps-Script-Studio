# GAS Studio v2
Cloudflare Workers + D1 (no R2) or original Docker backend.
## Cloudflare
1. Enable Apps Script API in Google Cloud and https://script.google.com/home/usersettings. Create Web OAuth client.
2. Create D1 database gas-studio in Cloudflare. Add its database_id to wrangler.toml under [[d1_databases]] (do not commit secrets). For local CLI: npm install; npx wrangler login; npx wrangler d1 migrations apply gas-studio --remote.
3. Set Worker secrets GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET (random >=32 chars), and ALLOWED_EMAIL (recommended for private use). Set BASE_URL to exact HTTPS Worker origin, no trailing slash. Register BASE_URL/auth/callback in Google OAuth redirect URIs. Testing-mode Google refresh tokens may expire after 7 days.
4. npm run cf:deploy. For Git integration connect this repo to Workers Builds, use npm run build:assets as build command and npx wrangler deploy as deploy command. Apply migrations before use; use existing D1 binding DB. Never commit OAuth credentials or Cloudflare API tokens.
5. Visit Worker URL and connect Google.
Backups are D1 text chunks, max 4 MB per project, manual deletion available. Session tokens encrypted AES-GCM, session lifetime 30 days; Google may revoke tokens sooner. Backup source is not application-level encrypted; restrict Cloudflare account access. Free limits may reject large operations, especially CPU; no guarantee for every project size. Backup restore loads a draft, then review and push. No atomic compare-and-swap in Google API; external concurrent writes remain possible.
## Docker
Original npm start and Dockerfile remain supported. Copy .env.example to .env and fill OAuth settings; use HTTPS reverse proxy for mobile. D1-specific project and backup controls only work on Workers.

## Optional Auto Discovery (Workers)
Enable Google Drive API in the OAuth Google Cloud project and add `https://www.googleapis.com/auth/drive.metadata.readonly` to Data Access. This is a restricted scope and may require Google approval/security assessment for public use. Normal login does not request it. Users separately opt in, must authorize the same Google identity, and can disable discovery for their current session. Google grant revocation is via Google Account settings. Lists standalone scripts with pagination; container-bound scripts still require their editor URL. No new D1 migration. Docker remains manual URL only.
