# Stage 1: Accounts, Business Profile, Facts, Photos, Consent

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A business owner can sign in by email link, give consent, set up a profile, record prices and offers, and upload photos, with no business able to see another's data.

**Architecture:** One Next.js app over PostgreSQL. Domain logic lives in plain TypeScript modules that take a database handle; pages and routes are thin. Every business-owned row is read and written inside `withTenant`, which switches to a restricted database role so row-level security applies.

**Tech Stack:** Node 22, pnpm 12.30.1, Next.js 16.5.3, React 19.3.1, TypeScript 6.0.3, drizzle-orm 0.45.4, drizzle-kit 0.31.11, pg 8.23.1, zod 4, sharp 0.35.6, Vitest 5.1.2, PGlite 0.6.4, Playwright 1.66.1, ESLint 9.

**Spec:** `docs/superpowers/specs/2026-12-24-fb-autopilot-design.md`

Not in this stage: Redis, the worker, Claude, Meta, S3, real email, `/privacy`, account deletion, billing.

## Global Constraints

- United States businesses, English only.
- Sign-up does not accept alcohol, cannabis, medical or financial businesses.
- One sign-in per business, one location per business in the UI; the data model has locations.
- Default posting days Monday, Wednesday, Friday (3 a week).
- Consent to AI processing is recorded before the owner can enter business data.
- Facebook is never the app login.
- Secrets and uploaded files live outside the repository and outside OneDrive: `%USERPROFILE%\.fb-autopilot\.env` and `%USERPROFILE%\.fb-autopilot\data`.
- Never read or print a `.env` file. The owner writes it; the repo holds `env.example`.
- Never log tokens, sign-in links (except the development mailer), email addresses or file contents.
- Tests never call an external service.
- Before using a Next.js 16 API, check its current documentation; do not rely on memory.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`.

## Review Focus

1. An email scanner opens the sign-in link first: the link must still work for the owner (Task 3, 4).
2. An iPhone owner uploads a HEIC photo: a clear message says what to do, no crash (Task 7).
3. An offer ends "today" for the business while it is already tomorrow in UTC: still active (Task 6).
4. Prices typed as `$1,200.50`, `35`, `$ 35`, or `35-40`: the first three parse, the range is rejected with a message (Task 6).
5. The setup form is submitted twice: one business, no error page (Task 5).

---

## File map

```
env.example  docker-compose.yml  next.config.ts  drizzle.config.ts  vitest.config.ts  playwright.config.ts
drizzle/                  migrations (generated plus one hand-written for roles and RLS)
src/env.ts                validated settings
src/db/{schema,client,tenant,audit}.ts
src/auth/{tokens,login,session,rate-limit}.ts
src/mail/mailer.ts
src/business/{eligibility,consent,profile}.ts
src/facts/{money,facts}.ts
src/photos/{process,storage,photos}.ts
src/web/{current-user,origin}.ts
src/proxy.ts              security headers
src/app/…                 pages and routes
test/helpers/db.ts  tests/*.test.ts  e2e/owner-setup.spec.ts
```

---

### Task 1: Repository, tooling and project setup

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `eslint.config.mjs`, `.gitignore`, `env.example`, `docker-compose.yml`, `src/env.ts`, `src/app/layout.tsx`, `src/app/page.tsx`, `.claude/skills/security-testing/SKILL.md`, `tests/env.test.ts`
- Modify: `.mcp.json`, `.claude/settings.json`, `.claude/rules/meta-compliance.md`, `.claude/skills/{daily-draft-pipeline,meta-oauth-pages,comment-dm-webhooks}/SKILL.md`

**Interfaces:**
- Produces: `parseEnv(source: Record<string, string | undefined>): Env` and `getEnv(): Env`, where `Env = { DATABASE_URL: string; APP_URL: string; DATA_DIR: string; NODE_ENV: 'development'|'test'|'production' }`. `DATA_DIR` defaults to `<home>/.fb-autopilot/data`. Path alias `@/*` → `src/*`.

- [ ] **Step 1: Make `fb-autopilot` its own repository**

Run `git init -b main` inside `fb-autopilot`. `.gitignore` covers `node_modules`, `.next`, `.env*`, `test-results`, `playwright-report`, `*.tsbuildinfo`, `.claude/settings.local.json`. Commit the existing `CLAUDE.md`, `.claude/`, `docs/`.

- [ ] **Step 2: Apply the setup changes (spec §12)**

- `.mcp.json`: `{"mcpServers": {}}`.
- `settings.json`: keep the hook; add `permissions.deny`: `Read(**/.env)`, `Read(**/.env.*)`, `Read(~/.fb-autopilot/**)`.
- Meta rule `paths`: `src/**`; add the line "`pages_read_user_content` for reading comments (phase 2)".
- Skills: daily-draft gains business time zone, pause/stop, `HELD` and `UNKNOWN` statuses, text-only post when no unused photo (replacing the pause); meta-oauth gains `state` check and token revocation on disconnect; webhooks gains "treat comment and message text as untrusted input to the model".
- New `security-testing` skill: cross-tenant tests, unapproved and expired publish tests, `pnpm audit`, secret scan, OWASP ZAP baseline scan of a local or own hosted copy only.

- [ ] **Step 3: Scaffold the app**

Install pnpm with `corepack prepare pnpm@12.30.1 --activate` (fall back to `npm i -g pnpm@12.30.1`). Add the versions in the header. Scripts: `dev`, `build`, `start`, `typecheck` (`tsc --noEmit`), `lint` (`eslint .`), `test` (`vitest run`), `test:e2e` (`playwright test`), `db:generate`, `db:migrate`, `check` (typecheck, lint, test, build, `pnpm audit --prod`). `next.config.ts` loads `~/.fb-autopilot/.env` with `process.loadEnvFile` when the file exists. `docker-compose.yml` runs `postgres:17` bound to `127.0.0.1:5432` only, password taken from the environment.

- [ ] **Step 4: Write the failing test** (`tests/env.test.ts`)

```ts
test('rejects a missing DATABASE_URL', () => {
  expect(() => parseEnv({ APP_URL: 'http://localhost:3000' })).toThrow(/DATABASE_URL/)
})
test('requires https APP_URL in production', () => {
  expect(() => parseEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', APP_URL: 'http://a.example' })).toThrow(/https/)
})
```

- [ ] **Step 5:** `pnpm test` → FAIL. Implement `src/env.ts` with zod. `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build` → all pass.
- [ ] **Step 6:** Commit `chore: scaffold app and apply project setup changes`.

---

### Task 2: Database schema and tenant isolation

**Files:**
- Create: `src/db/schema.ts`, `src/db/client.ts`, `src/db/tenant.ts`, `src/db/audit.ts`, `drizzle.config.ts`, `drizzle/*`, `test/helpers/db.ts`, `tests/tenant.test.ts`

**Interfaces:**
- Produces:
  - Tables: `users(id, email unique lowercase, createdAt)`, `loginTokens(tokenHash pk, email, expiresAt, usedAt)`, `sessions(tokenHash pk, userId, expiresAt)`, `rateEvents(id, key, at)`, `businesses(id, name, type, description, services, hours, tone, timezone, topics text[], postingDays int[], postingTime, createdAt)`, `memberships(userId unique, businessId unique)`, `locations(id, businessId, name)`, `consents(id, businessId, kind, version, grantedAt, revokedAt)`, `facts(id, businessId, kind, label, detail, amountCents, percentOff, startsOn date, endsOn date, createdAt)`, `photos(id, businessId, storageKey, sha256, width, height, bytes, rightsConfirmedAt, createdAt)` unique `(businessId, sha256)`, `auditLogs(id, businessId, userId, action, targetId, at)`.
  - `type Db` (drizzle Postgres database with this schema, satisfied by both node-postgres and PGlite), `type Tx` (its transaction).
  - `getDb(): Db`
  - `withTenant<T>(db: Db, ctx: { userId: string; businessId: string }, fn: (tx: Tx) => Promise<T>): Promise<T>`
  - `audit(tx: Tx, e: { businessId: string; userId: string; action: string; targetId?: string }): Promise<void>`
  - `createTestDb(): Promise<Db>` (in-memory PGlite with all migrations)

- [ ] **Step 1: Write the failing tests** (`tests/tenant.test.ts`; seed businesses A and B, one fact and one photo each)

```ts
test('a tenant reads only its own rows', async () => {
  const rows = await withTenant(db, a, tx => tx.select().from(facts))
  expect(rows.map(r => r.businessId)).toEqual([a.businessId])
})
test('a tenant cannot update or delete another tenant row', async () => {
  await withTenant(db, a, tx => tx.delete(facts).where(eq(facts.id, factB)))
  expect(await withTenant(db, b, tx => tx.select().from(facts))).toHaveLength(1)
})
test('a tenant cannot insert a row for another business', async () => {
  await expect(withTenant(db, a, tx => tx.insert(facts).values({ ...factValues, businessId: b.businessId }))).rejects.toThrow()
})
test('the restricted role sees nothing without a tenant', async () => {
  // SET LOCAL ROLE app_user with no settings, then select facts → []
})
```

Repeat the first test for `photos`, `consents`, `locations`, `businesses`, `auditLogs`.

- [ ] **Step 2:** `pnpm test tests/tenant.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Generate the table migration; add a custom migration that creates role `app_user` (no login, no bypass), grants it to the connecting user (`GRANT app_user TO current_user`), grants it only the business tables, enables RLS on each, and adds policies:

```sql
-- every business table (businesses uses id instead of business_id)
using      (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
-- memberships
using      (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid
            and business_id = nullif(current_setting('app.business_id', true), '')::uuid)
```

`app_user` gets insert only on `audit_logs` plus select. `withTenant` opens a transaction, runs `SET LOCAL ROLE app_user`, sets both values with `set_config(..., true)` using bound parameters, then calls `fn`.

- [ ] **Step 4:** `pnpm test` → PASS. With Docker Desktop running, `docker compose up -d && pnpm db:migrate` → no errors.
- [ ] **Step 5:** Commit `feat: schema with row-level tenant isolation`.

---

### Task 3: Email-link sign-in logic

**Files:**
- Create: `src/auth/tokens.ts`, `src/auth/rate-limit.ts`, `src/auth/login.ts`, `src/auth/session.ts`, `src/mail/mailer.ts`, `tests/auth.test.ts`

**Interfaces:**
- Produces:
  - `newToken(): { token: string; hash: string }` (32 random bytes base64url; SHA-256 hex)
  - `allow(db, key: string, limit: number, windowMs: number, now: Date): Promise<boolean>`
  - `requestLogin(db, mailer, input: { email: string; ip: string; appUrl: string }, now = new Date()): Promise<{ ok: true } | { ok: false; reason: 'invalid_email' | 'rate_limited' }>`
  - `consumeLogin(db, token: string, now = new Date()): Promise<{ userId: string; sessionToken: string } | null>`
  - `getSessionUser(db, sessionToken: string, now = new Date()): Promise<{ userId: string } | null>`; `endSession(db, sessionToken): Promise<void>`
  - `interface Mailer { sendLoginLink(to: string, url: string): Promise<void> }`; `devMailer(dataDir)` prints the link and writes `outbox/<timestamp>.json`; `getMailer()` throws in production.

Values: link lives 15 minutes, single use; session 30 days; limits 5 requests per email per 15 minutes and 20 per IP per hour. Link is `${appUrl}/signin/confirm?token=…`.

- [ ] **Step 1: Write the failing tests**

```ts
test('link signs in once', async () => { /* consume → object; consume again → null */ })
test('link expires after 15 minutes', async () => { /* now + 15 min + 1 s → null */ })
test('two simultaneous uses give one session', async () => { /* Promise.all → exactly one non-null */ })
test('raw tokens are never stored', async () => { /* no loginTokens or sessions row equals the token */ })
test('6th request for one email is rate limited', async () => {})
test('email is case-insensitive: one user', async () => { /* A@x.com then a@x.com → same userId */ })
test('ended or expired session returns null', async () => {})
```

- [ ] **Step 2:** `pnpm test tests/auth.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Consume with one `UPDATE … WHERE used_at IS NULL AND expires_at > now RETURNING`; create the user on first successful consume.
- [ ] **Step 4:** `pnpm test` → PASS.
- [ ] **Step 5:** Commit `feat: passwordless sign-in logic`.

---

### Task 4: Sign-in pages, session cookie and security headers

**Files:**
- Create: `src/web/current-user.ts`, `src/web/origin.ts`, `src/proxy.ts`, `src/app/signin/page.tsx`, `src/app/signin/actions.ts`, `src/app/signin/confirm/page.tsx`, `src/app/signout/actions.ts`, `tests/web.test.ts`

**Interfaces:**
- Consumes: Task 3 functions.
- Produces:
  - `currentUser(): Promise<{ userId: string } | null>`; `requireUser(): Promise<{ userId: string }>` (redirects to `/signin`)
  - `requireBusiness(): Promise<{ userId: string; businessId: string }>` (redirects to `/setup` when there is no membership; the business ID is never taken from the request)
  - `isSameOrigin(originHeader: string | null, appUrl: string): boolean`
  - Cookie `__Host-session` in production, `session` otherwise: HttpOnly, SameSite=Lax, Path=/, Secure in production, 30 days.

- [ ] **Step 1: Write the failing tests**

```ts
test('origin must match exactly', () => {
  expect(isSameOrigin('https://app.example', 'https://app.example')).toBe(true)
  expect(isSameOrigin('https://app.example.evil.com', 'https://app.example')).toBe(false)
  expect(isSameOrigin(null, 'https://app.example')).toBe(false)
})
```

- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Build the pages.** Sign-in form always answers "Check your email for a sign-in link". The confirm page does **not** consume on GET; its "Sign in" button posts to a server action that does. `proxy.ts` sets a nonce-based Content-Security-Policy, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`, and HSTS in production.
- [ ] **Step 4:** `pnpm build` → passes. `pnpm dev`: sign in with the printed link; reload the confirm URL with GET before pressing the button and confirm it still works.
- [ ] **Step 5:** Commit `feat: sign-in pages and security headers`.

---

### Task 5: Consent and business setup

**Files:**
- Create: `src/business/eligibility.ts`, `src/business/consent.ts`, `src/business/profile.ts`, `src/app/setup/page.tsx`, `src/app/setup/actions.ts`, `src/app/settings/page.tsx`, `tests/business.test.ts`

**Interfaces:**
- Consumes: `withTenant`, `audit`, `requireUser`, `requireBusiness`.
- Produces:
  - `BUSINESS_TYPES = ['salon','restaurant','cafe','retail','auto','fitness','home_services','other']`
  - `isRestricted(text: string): boolean` (whole words for alcohol, cannabis, medical and financial trades, e.g. liquor, brewery, dispensary, cbd, clinic, pharmacy, loan, investment)
  - `profileSchema` (zod): `name` 1–80, `type` in `BUSINESS_TYPES`, `description` ≤500, `services` ≤1000, `hours` ≤300, `tone` `'friendly'|'professional'|'playful'`, `timezone` a US IANA zone, `topics` ≤10 × 80 chars, `postingDays` 1–7 unique values 0–6 (default `[1,3,5]`), `postingTime` `HH:MM` (default `10:00`); type `Profile`
  - `createBusiness(db, userId: string, input: { profile: unknown; aiConsent: boolean; notRestricted: boolean }): Promise<{ ok: true; businessId: string } | { ok: false; errors: Record<string, string> }>`
  - `updateProfile(db, ctx, input: unknown)` with the same result shape
  - `hasConsent(db, ctx, kind: 'ai_processing'): Promise<boolean>`; `AI_CONSENT_VERSION = '2026-12-24'`

Consent text shown beside the unchecked box: "I agree that my business details and photos are sent to Anthropic, our AI provider, to write post drafts."

- [ ] **Step 1: Write the failing tests**

```ts
test('no consent, no business', async () => { /* aiConsent:false → errors.aiConsent */ })
test('restricted trades are refused', async () => { /* name "Downtown Dispensary" → errors.type */ })
test('a restaurant that mentions a full bar is accepted', async () => {})
test('"loan" does not match "Sloane Nails"', () => { expect(isRestricted('Sloane Nails')).toBe(false) })
test('creating twice returns the same business', async () => { /* both ok, same id, one row */ })
test('consent and audit rows are written with the business', async () => {})
```

- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement.** Check the name, description and services with `isRestricted` (not the restaurant's menu-style topics). On a unique-violation for `memberships.userId`, return the existing business. Create business, membership, one location and the consent row in one `withTenant` call. Build the setup and settings pages; the form keeps what was typed when there are errors.
- [ ] **Step 4:** `pnpm test`, `pnpm typecheck` → PASS.
- [ ] **Step 5:** Commit `feat: consent and business profile`.

---

### Task 6: Prices, offers and events

**Files:**
- Create: `src/facts/money.ts`, `src/facts/facts.ts`, `src/app/facts/page.tsx`, `src/app/facts/actions.ts`, `tests/facts.test.ts`

**Interfaces:**
- Produces:
  - `parsePriceToCents(input: string): number | null`
  - `todayIn(timezone: string, now: Date): string` (`YYYY-MM-DD`)
  - `isActive(f: { startsOn: string | null; endsOn: string | null }, timezone: string, now: Date): boolean` (both ends inclusive)
  - `factSchema`: `kind` `'price'|'discount'|'event'|'hours'|'other'`, `label` 1–80, `detail` ≤500; `price` needs `amountCents`; `discount` needs `endsOn` and exactly one of `percentOff` (1–100) or `amountCents`; `event` needs `startsOn`; `endsOn >= startsOn`
  - `addFact(db, ctx, input: unknown)`, `deleteFact(db, ctx, id: string)`, `listActiveFacts(db, ctx, now = new Date())`

Stage 3 compares drafts against `amountCents`, `percentOff`, `startsOn`, `endsOn`.

- [ ] **Step 1: Write the failing tests**

```ts
test.each([['35', 3500], ['$35', 3500], ['$ 35', 3500], ['$1,200.50', 120050]])('parses %s', (s, c) => expect(parsePriceToCents(s)).toBe(c))
test.each(['35-40', 'free', '', '-5', '3.999'])('rejects %s', s => expect(parsePriceToCents(s)).toBeNull())
test('offer ending today is active late evening in New York', () => {
  expect(isActive({ startsOn: null, endsOn: '2026-12-31' }, 'America/New_York', new Date('2027-01-01T03:00:00Z'))).toBe(true)
  expect(isActive({ startsOn: null, endsOn: '2026-12-31' }, 'America/New_York', new Date('2027-01-01T05:00:00Z'))).toBe(false)
})
test('discount without an end date is refused', async () => {})
test('deleteFact with another business id changes nothing', async () => {})
```

- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** (`todayIn` with `Intl.DateTimeFormat`; every add and delete calls `audit`), then the page: list, add, delete; a range price shows "Enter one price, for example 35".
- [ ] **Step 4:** `pnpm test`, `pnpm typecheck` → PASS.
- [ ] **Step 5:** Commit `feat: confirmed prices, offers and events`.

---

### Task 7: Photo pool

**Files:**
- Create: `src/photos/process.ts`, `src/photos/storage.ts`, `src/photos/photos.ts`, `src/app/photos/page.tsx`, `src/app/api/photos/route.ts`, `src/app/api/photos/[id]/route.ts`, `tests/photos.test.ts`

**Interfaces:**
- Produces:
  - `processImage(input: Buffer): Promise<{ ok: true; data: Buffer; width: number; height: number; sha256: string } | { ok: false; reason: 'too_large' | 'unsupported' | 'heic' }>`
  - `interface PhotoStorage { put(key: string, data: Buffer): Promise<void>; get(key: string): Promise<Buffer>; delete(key: string): Promise<void> }`; `localStorage(dataDir): PhotoStorage` (keys `<businessId>/<uuid>.jpg`; a key resolving outside `dataDir` throws)
  - `addPhoto(db, storage, ctx, input: { data: Buffer; rightsConfirmed: boolean })`, `getPhoto(db, storage, ctx, id): Promise<Buffer | null>`, `deletePhoto(db, storage, ctx, id)`, `listPhotos(db, ctx)`

Values: ≤10 MB, ≤40 megapixels, JPEG/PNG/WebP by content not file name; output JPEG quality 85, longest side ≤2048, orientation applied, all metadata removed; ≤200 photos per business.

- [ ] **Step 1: Write the failing tests** (make images in the test with `sharp`)

```ts
test('location metadata is removed', async () => { /* input withExif GPS → output metadata().exif undefined */ })
test('a text file named .jpg is unsupported', async () => {})
test('HEIC is reported as heic', async () => { /* bytes with "ftypheic" header → reason 'heic' */ })
test('10 MB + 1 byte is too_large', async () => {})
test('same photo twice is stored once', async () => {})
test('upload without rights confirmation is refused', async () => {})
test('another business gets null for the photo', async () => {})
test('storage rejects ../ keys', async () => {})
```

- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement.** Every add and delete calls `audit`. The upload route requires a session, `isSameOrigin`, and rejects an oversized `Content-Length` before reading the body; limit 60 uploads per business per hour with `allow`. The image route looks the photo up through `withTenant` and returns 404 for anything else, with `Cache-Control: private, no-store`. HEIC message: "iPhone HEIC photos are not supported yet. On your iPhone choose Settings, Camera, Formats, Most Compatible, or send a JPEG." The page warns below 3 unused photos (one week at the default).
- [ ] **Step 4:** `pnpm test`, `pnpm build` → PASS.
- [ ] **Step 5:** Commit `feat: private photo pool`.

---

### Task 8: End-to-end check and owner instructions

**Files:**
- Create: `playwright.config.ts`, `e2e/owner-setup.spec.ts`, `README.md`

**Interfaces:**
- Consumes: the running app and the dev mailer outbox.

- [ ] **Step 1: Write the browser test.** Request a link → read it from `outbox` → press "Sign in" → accept consent and save a profile → add a discount → upload a generated JPEG → see it listed → sign out → `/photos` redirects to `/signin`. A second account requesting the first account's photo URL gets 404.
- [ ] **Step 2:** `pnpm test:e2e` against a test database in Docker → PASS.
- [ ] **Step 3: Write `README.md`** in plain language: install, the two values the owner puts in `%USERPROFILE%\.fb-autopilot\.env` (`DATABASE_URL`, `APP_URL`) plus the database password for Docker, start Docker Desktop, `pnpm dev`.
- [ ] **Step 4:** `pnpm check` → all pass. Report any `pnpm audit` findings.
- [ ] **Step 5:** Commit `test: owner setup flow and instructions`.
