# Public release checklist

This checklist is for the repository owner. A public GitHub repository and a public hosted service are separate decisions.

## Before changing repository visibility

- [ ] Review the full commit history, tags, releases, issues, pull requests, screenshots and logs for credentials or personal data.
- [ ] Confirm the Gitleaks history scan passes on the exact commit that will become public.
- [ ] Check commit author/committer email addresses. Git metadata can expose email addresses when a private repository becomes public.
- [ ] Confirm all source code, icons, fonts, screenshots and third-party assets may legally be redistributed.
- [ ] Review the MIT License attribution and confirm you own or can license the contributed code.
- [ ] Review README, Privacy Policy, Terms of Service and SECURITY.md for the actual hosted deployment.
- [ ] Keep production secrets in Cloudflare Worker Secrets or a protected deployment secret store, never in GitHub files.

## GitHub repository settings

In **Settings → Code security and analysis**, enable the features available to this account/repository:

- [ ] Secret scanning.
- [ ] Push protection.
- [ ] Dependabot alerts and security updates.
- [ ] Code scanning / CodeQL (the workflow in this repository runs when the repository is public).

In **Settings → Branches**, protect `main`:

- [ ] Require pull requests before merging.
- [ ] Require the CI and Security checks to pass.
- [ ] Require branches to be up to date where practical.
- [ ] Block force pushes and branch deletion.
- [ ] Limit who can push directly to `main`.

Feature availability can depend on the GitHub plan and repository visibility.

## Before deploying the new Worker code

- [ ] Back up the production D1 database.
- [ ] Confirm the Worker is bound to the intended D1 database.
- [ ] Apply migration `0002_rate_limits.sql` (or all pending migrations) to the target D1 database before deploying the Worker.
- [ ] Verify `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, and `BASE_URL` are configured as Worker secrets/variables in Cloudflare.
- [ ] Keep `ALLOWED_EMAIL` set for a private single-user instance. For a genuinely public multi-user service, intentionally decide whether it should be unset.
- [ ] Test login, project read/write, deployment, backup and restore using a non-production Google account and staging D1 first.
- [ ] Configure Cloudflare WAF/rate-limiting rules and usage/billing alerts. Application-level limits are only a baseline.
- [ ] Review Google OAuth verification requirements, especially the optional restricted Drive metadata scope, before inviting external users.

## Final visibility change

Only after the checks above are complete, change **Settings → General → Danger Zone → Change repository visibility → Make public**. This action exposes repository history and associated public-facing collaboration metadata; it does not automatically publish the hosted Worker or its D1 contents.
