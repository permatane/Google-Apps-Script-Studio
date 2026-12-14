# Contributing

Thanks for considering a contribution to Google Apps Script Studio.

## Before opening a pull request

1. Open an issue to discuss substantial changes before starting implementation.
2. Never include OAuth credentials, refresh tokens, Cloudflare tokens, `.env`, `.dev.vars`, user data, or real Apps Script source from another person.
3. Keep changes focused and include tests for security-sensitive behavior.
4. Run:
   ```sh
   npm install
   npm test
   npm run cf:check
   ```
5. Describe the security, migration, and deployment impact in the pull request.

## Pull requests

- Target the default branch.
- Explain the problem and solution.
- Include screenshots for UI changes where useful.
- Document any new environment variables, D1 migrations, OAuth scopes, and operational steps.
- Do not add dependencies without explaining why they are needed.

By submitting a contribution, you agree that it may be distributed under the repository's MIT License.
