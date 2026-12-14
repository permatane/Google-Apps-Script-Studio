# Security Policy

## Supported versions

Security fixes are developed against the latest code on the default branch. Older commits and forks may not receive security updates.

## Reporting a vulnerability

Please do not disclose suspected vulnerabilities in public GitHub issues, discussions, pull requests, or social media.

Use GitHub's **Report a vulnerability** feature in the repository Security tab when private vulnerability reporting is enabled. If that option is unavailable, contact the repository maintainer through the GitHub profile and request a private security-reporting channel. Include:
- A concise description and impact.
- Affected commit, version, or deployment mode (Cloudflare Worker or Docker).
- Reproduction steps or a minimal proof of concept.
- Any suggested mitigation.

Do not include real OAuth tokens, refresh tokens, passwords, private source code, personal data, or production user information in the report. Use synthetic test accounts and data.

## Response expectations

The maintainer will acknowledge reports when reasonably possible, assess severity and affected versions, and coordinate a fix and disclosure timeline with the reporter. No fixed response-time SLA is promised.

## Scope and deployment responsibility

This project handles Google OAuth credentials, Apps Script source code, and potentially sensitive backups. Operators are responsible for protecting Cloudflare/Docker infrastructure, secrets, D1 databases, backup volumes, OAuth configuration, and public endpoints. A successful repository scan does not guarantee that a deployment or its dependencies are vulnerability-free.
