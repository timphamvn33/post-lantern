---
name: security-testing
description: Security checks to run before merging or releasing FB Autopilot changes.
---

1. Test that one business cannot read, change or delete another's data, for every new table and route.
2. Test that unapproved and expired posts cannot be published (from stage 3).
3. Run `pnpm audit --prod` and report every finding.
4. Scan the diff for secrets and tokens before committing.
5. Run the OWASP ZAP baseline scan against a local copy or our own hosted copy only, never anyone else's site.
