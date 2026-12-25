# FB Autopilot

Stage 1: sign in by email link, set up a business, record prices and offers, upload photos.
It runs on your computer only. It does not post to Facebook or use AI yet.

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

3. Replace `choose-a-long-password` in **both** places with your own long password (letters and numbers only).
4. Start the database and create its tables:

   ```powershell
   docker compose --env-file "$env:USERPROFILE\.fb-autopilot\.env" up -d
   pnpm db:migrate
   ```

## Run

```powershell
pnpm dev
```

Open http://localhost:3000 and sign in with any email address. No email is sent yet: the sign-in link
is printed in the terminal window where `pnpm dev` is running.

Your photos are kept in `%USERPROFILE%\.fb-autopilot\data`.

## Checks

- `pnpm check` runs type checks, lint, tests, a build and a scan for vulnerable libraries.
- Browser test (uses a throwaway database, never your own):

  ```powershell
  docker run -d --name fbap-test-db -e POSTGRES_PASSWORD=test-only -e POSTGRES_DB=fb_autopilot -p 127.0.0.1:55432:5432 postgres:17
  $env:DATABASE_URL = "postgres://postgres:test-only@127.0.0.1:55432/fb_autopilot"
  pnpm db:migrate
  $env:E2E_DATABASE_URL = $env:DATABASE_URL
  pnpm exec playwright install chromium
  pnpm test:e2e
  Remove-Item Env:DATABASE_URL, Env:E2E_DATABASE_URL
  docker rm -f fbap-test-db
  ```

## Not ready for the internet

Hosting is stage 2. It still needs a real email provider, cloud photo storage, `/privacy`,
a database user that is not a superuser, and the visitor's address set by the hosting proxy.
