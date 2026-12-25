---
name: meta-oauth-pages
description: Implement Facebook Login for Business OAuth 2.0, token exchange, encryption, and Page selection for business accounts.
---

1. Build the OAuth callback to exchange the short-lived code for a user token, then a long-lived token, and fetch managed Pages (`pages_show_list`).
2. Handle Business Portfolio / Page selection edge cases (missing admin role, revoked permissions, expired tokens).
3. Persist encrypted Page tokens + `page_id` + token metadata; add a health-check endpoint/job that flags reconnect-needed Pages.
4. Write unit/integration tests with mocked Graph API responses before wiring live sandbox calls.

Also required: check the OAuth `state` value, and revoke and delete tokens on disconnect.
