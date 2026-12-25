# PostLantern

Drafts Facebook Page posts for a local business from its own photos, prices and offers. The owner
approves each week's drafts; approved posts are published on schedule.

Without any keys it runs in **practice mode**: a pretend Facebook, sample drafts instead of AI, and
emails saved to a folder. See `docs/LAUNCH.md` for what is needed to use it for real.

## You need

- Node.js 22.13 or newer, pnpm 12, Docker Desktop (running).

## First-time setup (PowerShell)

1. `pnpm install`
2. Create the folder `%USERPROFILE%\.fb-autopilot` and copy `env.example` to a file named `.env` inside it:

   ```powershell
   New-Item -ItemType Directory -Force "$env:USERPROFILE\.fb-autopilot"
   Copy-Item env.example "$env:USERPROFILE\.fb-autopilot\.env"
   notepad "$env:USERPROFILE\.fb-autopilot\.env"
   ```

   Already have a `.env` from before? Keep it, and check it has these lines for practice mode:
   `META_FAKE=1`, `AI_FAKE=1`, `META_INBOX=0`.

3. Replace `choose-a-long-password` in **both** places with your own long password (letters and numbers only).
4. Start the database and create its tables:

   ```powershell
   docker compose --env-file "$env:USERPROFILE\.fb-autopilot\.env" up -d
   pnpm db:migrate
   ```

## Run

```powershell
pnpm db:migrate   # again after every update
pnpm dev          # the website and the background worker
```

Open http://localhost:3000 and sign in with any email address. In practice mode no email is sent: the
sign-in page opens straight away (the link is also printed in the terminal). Click **Sign in**.

To try the whole flow: set up a business, add a price or offer, upload a photo, open **Facebook Page**
and connect the pretend Page, then use **Posts**.

Your photos are kept in `%USERPROFILE%\.fb-autopilot\data`. The pretend Page is the file
`fake-meta.json` there.

## Checks

- `pnpm check` runs type checks, lint, tests, a build and a scan for vulnerable libraries.
- `pnpm e2e` runs the browser tests on a fresh throwaway database (Git Bash, Docker running).
  First time: `pnpm exec playwright install chromium`. `E2E_PROD=1 pnpm e2e` tests the production build.
- `pnpm zap` runs the OWASP ZAP baseline scan on a local copy. The report is in `zap-report/`.

## Not ready for the internet

See `docs/LAUNCH.md`.
