# PostLantern

Plans Facebook Page posts for a local business. The owner fills boxes in a table of days and hours with
their words, photos or videos, or lets the AI write them, and approves what is to be published. Holiday
posts can come with an AI-made picture. **Nothing is published without the owner's approval, unless the
owner turns on "Post my plans without asking me".**

The project folder, database and settings folder still use the old name, `fb-autopilot`.

- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Life of a post](#life-of-a-post)
- [Where the code is](#where-the-code-is)
- [Data](#data)
- [Security](#security)
- [Set up and run](#set-up-and-run)
- [Tests and checks](#tests-and-checks)
- [When something goes wrong](#when-something-goes-wrong)
- [What is not proven yet](#what-is-not-proven-yet)

## Comments and messages

The **Comments/Messages** page lists what people write to your Page. The AI drafts an answer to each one, and nothing is sent
until you press **Approve and send** (unless you turn automatic replies on). The bell shows how many are waiting.

To turn it on:

1. In your app at developers.facebook.com, add `pages_read_user_content`, `pages_manage_engagement`, `pages_messaging` and
   `pages_manage_metadata`. If you use a Facebook Login for Business configuration, add them to the configuration too.
2. Set `META_INBOX=1` in your settings file.
3. Stop `pnpm dev`, run `pnpm db:migrate`, and start it again.
4. On the **Facebook Page** tab click **Connect again**.

How new ones arrive:

- The worker reads the Page about once a minute, so this works on your own computer. **Check now** reads it at once.
- Once the app has a public `https` address, Facebook can also push them to `/api/meta/webhook`
  (set `META_WEBHOOK_VERIFY_TOKEN` and subscribe the Page fields `feed` and `messages`).
- While your Facebook app is in development mode, only people with a role on the app are delivered. Real customers need App Review.
- Facebook allows replies to a message for 24 hours. Older ones are answered in your Page inbox.

## Tech stack

| Area | What is used |
|---|---|
| Language | TypeScript 6 on Node.js 22.13 or newer |
| Website | Next.js 16.5 (App Router, server actions), React 19, plain CSS in `src/app/globals.css` |
| Background worker | A Node process run with `tsx` (`src/worker/main.ts`) |
| Database | PostgreSQL 17 in Docker, Drizzle ORM, row-level security |
| Validation | Zod |
| AI text | Google Gemini (`@google/genai`): flash-lite first, then larger Flash models when busy |
| AI pictures | Gemini image models (paid; Google has no free tier for them) |
| Images | sharp (resizing, removing location data) |
| Facebook | Graph API v27.0, Facebook Login for Business |
| Email | Resend; in development, a folder on disk |
| Payments | Stripe |
| Tests | Vitest with PGlite (in-memory PostgreSQL), Playwright, OWASP ZAP |
| Packages | pnpm 12 |

## Architecture

One codebase, two processes, one database.

```mermaid
flowchart LR
  Owner([Owner's browser]) --> Web[Next.js website]
  Web --> DB[(PostgreSQL)]
  Worker[Background worker] --> DB
  Web --> Files[(Photo and video folder)]
  Worker --> Files
  Web --> Gemini[Google Gemini]
  Worker --> Gemini
  Web --> Meta[Facebook Graph API]
  Worker --> Meta
  Worker --> Mail[Email]
  Meta -- webhooks --> Web
  Stripe[Stripe] -- webhooks --> Web
```

**The website** handles sign-in, setup, uploads, approving and editing posts, connecting a Page, billing,
and the webhooks.

**The worker** runs every 30 seconds, in two separate loops so slow AI calls never delay a due post:

- *Publishing:* expires unapproved drafts, publishes approved posts that are due, and checks the Page when
  Facebook did not answer.
- *Content:* drafts holiday posts, sends day-before reminders, answers comments and messages (when the inbox is
  on), sends reminder emails, and deletes old data.

The worker works only for a business that has a connected Page and, when billing is on, a paid plan.

**Outside services sit behind small interfaces**, each with a stand-in for local use and tests:

| Interface | Real | Stand-in |
|---|---|---|
| `Writer`, `Illustrator` (`src/ai`) | `gemini.ts` | `fake.ts` (`AI_FAKE=1`) |
| `MetaClient` (`src/meta`) | `graph.ts` | `fake.ts` (`META_FAKE=1`) |
| `Mailer` (`src/mail`) | Resend | files in the data folder |
| `PhotoStorage` (`src/photos`) | local disk | a temporary folder in tests |

## Life of a post

```mermaid
stateDiagram-v2
  [*] --> DRAFT: box filled
  DRAFT --> PENDING_APPROVAL: plan sent
  [*] --> PENDING_APPROVAL: holiday or photo upload
  [*] --> HELD: a check blocks it
  PENDING_APPROVAL --> APPROVED: owner approves
  APPROVED --> PENDING_APPROVAL: any edit
  APPROVED --> PUBLISHING: due
  PUBLISHING --> PUBLISHED
  PUBLISHING --> FAILED: Facebook refuses
  PUBLISHING --> UNKNOWN: no answer
  UNKNOWN --> PUBLISHED: found on the Page
  UNKNOWN --> FAILED: not found
  PENDING_APPROVAL --> EXPIRED: time passed
  PENDING_APPROVAL --> CANCELLED: removed
```

Rules that must stay true:

- Only `APPROVED` posts are published.
- Changing the words, date, photo or video removes the approval.
- A post is never sent twice. `slotKey` stops a day or holiday being drafted twice, and an unanswered send
  is looked up on the Page instead of being sent again.
- The claims in every AI draft are checked, and unsupported ones are shown to the owner as warnings.

## Where the code is

| Path | What is in it |
|---|---|
| `src/app/` | Pages, server actions (`actions.ts`), API routes (`api/`) |
| `src/posts/draft.ts` | The AI's wording and checks, a post from an upload, "write it again", daily AI limit |
| `src/posts/plan.ts` | The table: filling a box, sending the plan, posting without asking, reminders |
| `src/posts/holidays.ts` | Holiday dates, holiday drafts, new picture |
| `src/posts/posts.ts` | Create, edit, approve, cancel, stop posting |
| `src/posts/publish.ts` | Sending to Facebook, retries, recovery |
| `src/posts/check.ts` | Checks on prices, offers and dates in a draft |
| `src/ai/gemini.ts` | Prompts, model lists, error messages |
| `src/meta/` | Facebook login, Page connection, Graph calls, webhook signatures |
| `src/inbox/` | Reading comments and messages, drafting and sending replies, the notification bell |
| `src/auth/`, `src/web/` | Sign-in links, sessions, rate limits, origin checks |
| `src/account/` | AI consent, account and data deletion |
| `src/db/` | Schema, tenant access, safe error messages, audit log |
| `src/proxy.ts` | Content Security Policy and other security headers |
| `src/env.ts` | Every setting and its rules |
| `src/worker/` | Worker loops and jobs |
| `drizzle/` | Database migrations |
| `tests/`, `e2e/` | Unit and browser tests |
| `docs/LAUNCH.md` | What is needed before real use |
| `docs/superpowers/` | Design notes and plans |

## Data

| Table | Holds |
|---|---|
| `users`, `login_tokens`, `sessions`, `rate_events` | Sign-in and limits. The restricted role cannot read these |
| `businesses`, `memberships` | Business profile, schedule, chosen holidays |
| `posts` | Drafts and published posts, with status, warnings and schedule |
| `photos` | Photos and videos; `generated` marks AI holiday pictures |
| `page_connections`, `connect_sessions` | Facebook Page and encrypted tokens |
| `consents`, `audit_logs`, `notices` | AI consent, what was done, emails already sent |
| `inbox_items`, `opt_outs` | Comments and messages |
| `subscriptions`, `data_deletions` | Billing state, handled Facebook deletion requests |

Photo and video files are not in the database. They are in the `data` folder next to your settings.

To change the database: edit `src/db/schema.ts`, run `pnpm db:generate`, check the new file in `drizzle/`,
then `pnpm db:migrate`. A new table also needs its row-level security policy written by hand (see
`drizzle/0001_tenant_rls.sql`).

## Security

- **One business cannot see another.** Business data is read and written through `withTenant`
  (`src/db/tenant.ts`), which uses a restricted database role with row-level security. The IDs come from
  the session, never from the request.
- **Facebook tokens are encrypted** with AES-256-GCM (`src/crypto/secrets.ts`) using `TOKEN_KEY`.
- **No passwords.** Sign-in is by a link that works once, for 15 minutes. Only hashes of links and
  sessions are stored. Sessions last 30 days.
- **Webhooks** are refused unless their signature is correct.
- **Logs never hold** tokens, email addresses, post text or file contents. The one exception is the
  development mailer, which prints sign-in links.
- **Secrets stay outside the project**, in `%USERPROFILE%\.fb-autopilot\.env`. Never commit that file.
- **Uploads** are checked by content, and location data is removed. Photos are re-encoded.
- **Daily limits** per business: 40 AI drafts and 10 AI pictures.

The Meta rules this project follows are in `.claude/rules/meta-compliance.md`.

## Set up and run

You need Node.js 22.13 or newer, pnpm 12 and Docker Desktop (running). Commands are for PowerShell.

1. `pnpm install`
2. Create your settings file outside the project:

   ```powershell
   New-Item -ItemType Directory -Force "$env:USERPROFILE\.fb-autopilot"
   Copy-Item env.example "$env:USERPROFILE\.fb-autopilot\.env"
   notepad "$env:USERPROFILE\.fb-autopilot\.env"
   ```

   If you already have a settings file, keep it. Copying over it would lose `TOKEN_KEY`.
3. Replace `choose-a-long-password` in **both** places with your own (letters and numbers only).
4. Start the database and create its tables:

   ```powershell
   docker compose --env-file "$env:USERPROFILE\.fb-autopilot\.env" up -d
   pnpm db:migrate
   ```

5. Run it:

   ```powershell
   pnpm db:migrate   # again after every update
   pnpm dev          # website and worker
   ```

Open http://localhost:3000 and sign in with any email address. In development no email is sent: the
sign-in page opens straight away, and the link is also printed in the terminal.

### Settings

Every setting is described in `env.example`. Restart `pnpm dev` after changing one.

| Setting | Meaning |
|---|---|
| `DATABASE_URL`, `POSTGRES_PASSWORD`, `APP_URL` | Always needed |
| `META_FAKE=1`, `AI_FAKE=1` | Practice mode: pretend Facebook, sample drafts and plain squares as pictures |
| `GEMINI_API_KEY` | Real AI. Pictures also need billing turned on in Google AI Studio |
| `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID`, `TOKEN_KEY` | Real Facebook (with `META_FAKE=0`) |
| `META_INBOX`, `META_WEBHOOK_VERIFY_TOKEN` | Comment and message replies |
| `RESEND_API_KEY`, `MAIL_FROM`, `SUPPORT_EMAIL` | Real email |
| `STRIPE_*` | Billing. All four or none |

## Tests and checks

| Command | What it does |
|---|---|
| `pnpm typecheck && pnpm lint` | Types and style |
| `pnpm test` | Unit tests. No external service is called. Takes several minutes |
| `pnpm e2e` | Browser tests on a throwaway database (Git Bash, Docker). First: `pnpm exec playwright install chromium` |
| `E2E_PROD=1 pnpm e2e` | The same against the production build. Stop `pnpm dev` first |
| `pnpm check` | Type check, lint, tests, build, and a scan for vulnerable libraries |
| `pnpm zap` | OWASP ZAP baseline scan of a local copy. Report in `zap-report/` |

## When something goes wrong

Start with the terminal running `pnpm dev`. Lines marked `[web]` come from the website, `[worker]` from the
worker. In development the website also writes `.next/dev/logs/next-development.log`.

| What you see | What it means | What to do |
|---|---|---|
| `28P01` | Wrong database password | Make `DATABASE_URL` use the password the database was created with |
| `ECONNREFUSED` | Database not running | Start Docker Desktop, then the `docker compose` command above |
| `42P01` or `42703` | Database is out of date | `pnpm db:migrate` |
| `AI request failed: 429` | Too many requests, or the free daily limit | Wait, or turn on billing |
| `AI request failed: 503` | Google is busy | The next model is tried; if all fail, wait a few minutes |
| `The key was rejected` | Bad key | Check `GEMINI_API_KEY` |
| `AI answer from ... not used` | Google refused or sent something unusable | Try again, or write the post yourself |
| `AI picture request failed: 429` | No billing for pictures, or too many requests | Turn on billing in Google AI Studio, or wait |
| "Google could not make the picture" | Same, or Google is busy | See the `AI picture` line in the terminal |
| "The AI writer is not available" | No key and practice mode off | Set `GEMINI_API_KEY` or `AI_FAKE=1` |
| "Today's AI limit is used up" | 40 drafts or 10 pictures in 24 hours | Wait |
| "Facebook connection is not set up yet" | `META_APP_ID` or `META_APP_SECRET` missing | Add them and restart |
| "Facebook did not accept the connection" | The login code or the Page list was refused | Check the app secret, redirect URI and configuration |
| Facebook shows its own error page | The Meta app is set up wrongly | The redirect URI must be exactly `<APP_URL>/api/meta/callback`; you need a role on the app |
| A planned post was not published | Not sent or not approved by its time, or posting stopped | Approve it before its time |
| Sign-in email never arrives | Development does not send email | Use the page that opens, or the link in the terminal |

Useful for looking around (these change nothing):

```powershell
git log --oneline -20
docker exec fb-autopilot-db-1 psql -U postgres -d fb_autopilot -c "select status, count(*) from posts group by status"
```

Back up before changing anything important: the database, the `data` folder and `TOKEN_KEY`. Without the
key, every Page has to be connected again.

## What is not proven yet

- **Publishing to real Facebook has not been confirmed.** Connecting a Page works.
- **AI pictures have never been made for real.** Only the stand-in and the request shape are tested.
- **It is not hosted.** It runs on this computer only, so a phone cannot reach it and Facebook webhooks
  cannot arrive.
- The privacy policy and terms are a plain draft that a lawyer has not read.
- There is no phone app. A hosted website can be added to a phone's home screen.

See `docs/LAUNCH.md` for the steps to real use.
