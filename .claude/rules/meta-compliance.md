---
paths:
  - "src/**"
---

# Meta Platform Guardrails
- Only target Facebook Pages via Page/System User tokens; reject personal profile assumptions.
- Enforce least-privilege scopes (`pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_engagement`, `pages_messaging` only when inbox features are enabled).
- Verify `X-Hub-Signature-256` on all incoming Meta webhook requests before parsing payloads.
- Respect Messenger's 24-hour messaging window and include clear automated-assistant disclosure where required.
- Keep `/privacy` and data-deletion callback endpoints implemented and documented for App Review.
- `pages_read_user_content` for reading comments (phase 2).
