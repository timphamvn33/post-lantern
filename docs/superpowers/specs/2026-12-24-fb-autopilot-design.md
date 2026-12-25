# FB Autopilot: design

Date: 2026-12-24. Status: **approved by the owner on 2026-12-24.**
Items marked *(proposed)* were not decided by the product owner; correct any of them.

## 1. Why

Local business owners find Facebook marketing expensive and tied to agencies. They want their Page to stay active with posts about new events, discounts and photos, so customers feel looked after and come back, with very little work from the owner.

**Promise to the owner:** "A few minutes a week and your Page stays active. No agency." The few minutes is a target to measure, not a proven number.

## 2. Goals, non-goals, anti-goals

**Goals (v1)**
- Any local business in the United States, English. Data is stored in a US region.
- Recurring posts to a Facebook Page until the owner pauses or stops.
- Owner approves one week of drafts at once.
- New events and discounts are easy to add.
- Strong protection of business and customer data.

**Non-goals (v1)**
- Comment and Messenger replies (phase 2).
- Ads and ad spend, Instagram or other networks, other languages.
- AI-generated or AI-altered images.
- Native phone apps (later phase).
- Full autopilot without approval.

**Anti-goals** (failure even if the software works)
- A post states a price, discount or event the owner never confirmed.
- An expired offer is published.
- One business sees or posts another's data.
- Posts read the same every week.
- The weekly review takes so long that owners stop doing it.

## 3. Approaches

| Approach | Trade-off | Result |
|---|---|---|
| A. One TypeScript web app plus background worker | Fewest parts to secure; phone app later | **Chosen** |
| B. NestJS API plus Python LangGraph agents (the `fb_ai_agent` blueprint) | Flexible for many agents; much more to build and secure | Rejected |
| C. Third-party posting service | Faster start; another company handles customers' Page access | Rejected |

Weekly batch approval was chosen over approving every post (more work) and over full autopilot (wrong posts go out unseen).

## 4. How it works for the owner

1. **Sign up** by email link *(proposed)*. Facebook is used only to connect a Page, never as the app login.
2. **Consent** to sending business details and photos to the AI provider, before anything is sent.
3. **Set up** the business profile: type, services, prices, hours, tone, time zone, topics, posting days (default 3 posts a week, *proposed*).
4. **Upload photos**, confirming they have the right to use them.
5. **Connect the Page.**
6. **Weekly check-in** *(proposed)*: the app emails "Anything new next week?" The owner adds events, discounts (with end date) and photos. No answer is fine; drafts then use the profile and topics.
7. **Weekly review:** each draft shows photo, text, time, the facts it used and any warnings. "Approve all" covers drafts without warnings. Warned drafts need a decision each.
8. **Publishing** happens at the scheduled times.
9. **Add a post now** for something urgent; it uses the same checks and approval.
10. **Pause / Stop** cancels everything not yet published.

Rules:
- Nothing unapproved is published. Unapproved drafts get one reminder, then expire at their scheduled time.
- Editing an approved post removes its approval.
- An offer's end date is checked again at publish time.
- Photos are not reused within 60 days *(proposed)*. The owner is warned when less than a week of unused photos remains.
- With no unused photo, the app drafts a text-only post from events, offers and topics, and asks for new photos *(proposed)*. It does not pause. This replaces the empty-pool pause in the `daily-draft-pipeline` skill.
- One sign-in per business in v1, one location and one Page *(proposed)*. The data model has locations from the start so the Multi-Location tier can be added without a migration.
- Sign-up does not accept alcohol, cannabis, medical or financial businesses in v1 *(proposed)*: their advertising rules need checks this design does not have.

## 5. Trust checks (support the promise)

- **Fact check:** prices, discounts, dates and hours in a draft must match an owner-confirmed fact. Otherwise the draft is held. Code compares extracted values with stored facts; the AI's own opinion that it is correct does not count.
- **Photo check:** the AI flags visible faces and likely children; the owner confirms permission. Nobody is identified and no face data is stored. This can miss faces, so it assists the owner and does not replace their review.
- **Result note** *(proposed)*: an optional offer phrase ("mention FB10") lets the owner count returns. v1 cannot prove that posts bring customers back and must not claim to.

## 6. Parts

```
Browser ── Web app (Next.js) ── PostgreSQL
                 │                  │
                 │              Redis queue
                 │                  │
           Object storage ───── Worker ── Claude API
                                    └──── Meta Graph API
```

Stack *(proposed)*: pnpm, TypeScript, Next.js, PostgreSQL, Redis with BullMQ, S3-compatible private storage, Vitest, Playwright.

The "AI agents" are fixed steps, not free-roaming agents:
`choose photo and topic → write (AI) → extract claims (AI) → check claims (code) → owner approval → publish (code)`.
The AI has no tools, no tokens and no database access.

**Model** *(proposed)*: `claude-opus-5-6` behind a small provider interface, with server-side refusal fallback. It requires 30-day data retention by the provider, which the privacy policy must state.

Estimated AI cost per business per month, assuming 30 posts and about 5,000 input and 1,500 output tokens each (writing plus checking; unmeasured):

| Model | Standard | Batch |
|---|---|---|
| Opus 5.6 | about $1.50 | about $0.75 |
| Sonnet 5.6 | about $0.75 | about $0.38 |
| Haiku 5.5 | about $0.04 | about $0.02 |

Measure real token use and compare quality before changing models.

**Data records:** user, business, membership, location, page connection (encrypted token), business fact (with validity dates), photo, schedule, weekly batch, post (status, idempotency key, remote post ID), consent, audit log.

**Post status:** `DRAFT → PENDING_APPROVAL → APPROVED → PUBLISHING → PUBLISHED`, with `HELD`, `EXPIRED`, `CANCELLED`, `FAILED`, `UNKNOWN`.

## 7. Failure handling

- One weekly batch per business per week; one job per post (unique keys in the database).
- A publish that times out becomes `UNKNOWN`. Check the Page for the post before any retry. Do not assume Meta deduplicates requests.
- Revoked or expired Page access pauses the schedule and asks the owner to reconnect.
- AI failure or refusal: retry within limits, then tell the owner; never publish a fallback text unapproved.
- Per-business limits on drafts and regenerations to cap cost.

## 8. Security

- Page tokens encrypted with AES-256-GCM, key outside the database (KMS in production), key version stored for rotation. Tokens never reach the browser, logs or AI.
- Every query scoped by business; tests try to cross tenants. PostgreSQL row-level security as a second layer.
- OAuth `state` check; minimal scopes: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`.
- Secure session cookies, CSRF protection, rate limits, single-use expiring email links. Email links never approve a post without sign-in.
- Uploads: type and size checks, re-encode images, strip location data, private storage with short-lived links. Meta receives the image through upload or a short-lived link.
- Profile text, check-in answers and photos are untrusted input to the AI (prompt injection).
- Disconnect revokes and deletes tokens. In-app account deletion and Meta data deletion callback. `/privacy` page.
- Secrets outside the repository and outside OneDrive-synced folders; secret and dependency scans in CI.

## 9. Testing

- Unit and integration tests with mocked Meta and AI calls; never publish to a real Page in tests.
- Security tests: cross-tenant access, token encryption and log redaction, OAuth state, session and CSRF, upload abuse, prompt injection, expired-offer and unapproved publish.
- Checklist: OWASP ASVS for web; MASVS when phone apps start.
- Free automated checks: OWASP ZAP web scan, dependency audit, secret scan, and a code security review.
- OWASP ZAP is the only outside tool for web testing for now (owner's decision, budget). A paid outside penetration test is deferred, not required for launch (cost). Revisit once there are paying customers. Until then no independent person has tested the security.

## 10. Build order

Each stage gets its own plan. Meta Business Verification is started alongside stage 1, not left to stage 4.

1. Accounts, business profile, facts, photo pool, consent.
2. Facebook Page connection, plus publish, edit and delete one post by hand. Host it with `/privacy` and data deletion, then submit to Meta App Review (needs Business Verification) before building further. Meta asks for a screen recording of login, then creating, editing and deleting a post.
3. Weekly drafts, checks, review, scheduled publish, edit and delete, pause and stop.
4. Security hardening, OWASP ZAP scan, account deletion.
5. Billing with Stripe ($29 / $49 / $99).
6. Comment and message replies.
7. Phone apps, including Apple and Google in-app purchase rules.

**Releases** (rough estimate, 2026-12-24)

| Release | Who can use it | Target |
|---|---|---|
| Test version (stages 1–3, run locally) | Owner's own Page | About 1 week |
| Pilot (hosted, hardened, manual billing) | A few invited shops added to the Meta app | About 1 month |
| Public | Any US business | 2 months or more; depends on Meta |

## 11. Owner actions outside the code

- Meta developer app, Business Verification and App Review. Needed before outside customers can connect. Start early.
- A business entity, domain, privacy policy and terms (legal review).
- Accounts for hosting, email, storage, the AI provider and Stripe.
- Show the weekly review screen to 5 to 10 owners and ask whether they would pay.

## 12. Project setup changes (with stage 1)

- Remove the two archived MCP servers from `.mcp.json`.
- Apply the Meta rule to all source files that touch Meta, and add `pages_read_user_content` for phase 2.
- Skills: add time zones, pause/stop, held and unknown posts, OAuth state, token revocation, injection defense.
- Add a security-testing skill.
- Block reading `.env` files, not only editing them.
- Give `fb-autopilot` its own Git repository; install `pnpm`.

## 13. Left to the builder

Screen layout, database library, email provider, hosting, exact limits, queue retry timings.

## Open risks

- Owners may not do the weekly review. Measure approval rate from the first pilot.
- Meta may reject or delay App Review.
- Competitors (PostPixel, Contello) can copy any feature.
- Organic posts alone may not bring many customers back.
