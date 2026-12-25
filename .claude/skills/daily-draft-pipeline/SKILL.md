---
name: daily-draft-pipeline
description: Build the scheduled worker that selects an unused photo, runs topic research, drafts a post for approval, and publishes on approval.
---

1. Query active schedules due in the current window; enforce idempotency so a day cannot double-draft or double-publish.
2. Pick an unused asset from object storage; fall back cleanly (pause schedule + notify owner) if the pool is empty.
3. Run bounded topic research + LLM drafting grounded in the business profile; save as `PENDING_APPROVAL`.
4. Emit a one-tap approval notification (email/SMS/push token).
5. On approval, publish via Graph API (`pages_manage_posts`), record the remote post ID, and mark the photo used.

Also required:
- Use the business time zone for schedules and offer end dates.
- Pause or stop cancels everything not yet published.
- A draft that fails the fact check is `HELD`; a publish that timed out is `UNKNOWN` and is checked on the Page before any retry.
- With no unused photo, draft a text-only post and ask for new photos. This replaces the pause in step 2.
