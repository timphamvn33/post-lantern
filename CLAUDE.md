# FB Autopilot MVP

AI-assisted Facebook Page automation SaaS for local businesses:
- Users upload a photo pool, set a business profile, recurring topic, and daily schedule.
- Background workers research + draft a post (`PENDING_APPROVAL`), notify the owner, and publish via Meta Graph API after approval.
- Phase 2: Webhooks auto-reply to Page comments and Messenger DMs with human-in-the-loop guardrails.

## Stack & Conventions
- Keep v1 web-first (no native mobile apps yet).
- Target pricing model in billing logic: flat monthly tiers ($29 Starter, $49 Pro, $99 Multi-Location) with Stripe.
- Never store raw Meta user/page access tokens in plaintext; encrypt at rest (AES-256-GCM or KMS).
- Never request Facebook passwords; use Facebook Login for Business (OAuth 2.0) for Business/Creator Pages only.
- Prefer small, testable modules with explicit error handling and idempotency keys on publish/reply jobs.

## Common Commands
- Install deps: `pnpm install`
- Run dev (web + worker): `pnpm dev`
- Typecheck & lint: `pnpm typecheck && pnpm lint`
- Tests: `pnpm test`
