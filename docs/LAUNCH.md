# What you need to do before real use

The code runs in practice mode without any of this. Do the steps in order.

## 1. AI drafts (about 10 minutes)

Create a Gemini API key at aistudio.google.com, put it in `GEMINI_API_KEY`, set `AI_FAKE=0`, restart.
Read a few weeks of drafts yourself before trusting them: no real AI output has been tested yet.
The free tier is for your own testing: Google may use what you send and people there may read it.
Turn on billing for the key before real customers use the app (Google requires it in the EU, UK and Switzerland).

## 2. Your own Facebook Page (test version)

1. Create a Business app at developers.facebook.com.
2. Add Facebook Login. Valid redirect URI: `<APP_URL>/api/meta/callback`.
3. Set `META_APP_ID`, `META_APP_SECRET`, `TOKEN_KEY`; set `META_FAKE=0`.
4. While the app is in development mode, only people with a role on the app can connect.
   Connect your own Page, then publish, edit and delete one test post.

The calls to Facebook follow Meta's documentation (Graph API v27.0, read on 2026-12-24) but **have never
been run against Facebook**. Expect to fix something at this step. Check in particular: photo upload,
the Page list, and finding a post again after a timeout.

## 3. Hosting (needed before App Review)

Still to be built or chosen:

- A domain with https, and a host in a US region that can run the website **and** the worker.
- PostgreSQL with backups. Connect as a user that is **not** a superuser; it needs to own the tables
  and be able to create the `app_user` role. This has not been tried.
- Photo storage: the app writes to a local disk (`DATA_DIR`). Use a persistent disk, or add a cloud
  storage version of `PhotoStorage` (`src/photos/storage.ts`).
- Email: Resend account and a verified sending domain (`RESEND_API_KEY`, `MAIL_FROM`).
- A proxy in front that sets `x-forwarded-for`, so sign-in limits cannot be bypassed.
- Keep `TOKEN_KEY` and other secrets in the host's secret store, and back the key up.
- Set `SUPPORT_EMAIL`.

## 4. Meta Business Verification and App Review

Start Business Verification now; it can take weeks and needs a registered business.

In the app dashboard enter:

- Privacy policy: `<APP_URL>/privacy`
- Terms: `<APP_URL>/terms`
- Data deletion request URL: `<APP_URL>/api/meta/data-deletion`

Ask only for `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`.
The last one is for Pages in a business portfolio; drop it if connecting works without it.

Screen recording: sign in, connect the Page through Facebook's dialog, add a post, publish it, show it
on the Page, edit it, delete it. Give the reviewer a test sign-in that works without your email.

Nobody can promise approval. Have a lawyer read the privacy policy and terms: they are a plain draft.

## 5. Comments and messages (later, a second review)

Set `META_INBOX=1` and `META_WEBHOOK_VERIFY_TOKEN`. Webhook URL: `<APP_URL>/api/meta/webhook`, fields
`feed` and `messages`. This needs `pages_manage_metadata`, `pages_manage_engagement`,
`pages_read_user_content` and `pages_messaging`, so submit it only after posting is approved.

## 6. Billing

1. In Stripe create two monthly prices: Starter $29 and Pro $49. Turn on the customer portal.
2. Webhook URL `<APP_URL>/api/stripe/webhook`, events `checkout.session.completed` and
   `customer.subscription.*`.
3. Set the four `STRIPE_` values. Test in Stripe test mode first.

Once set, **every business without a paid plan stops getting drafts and publishing**, including yours.
There is no free trial. The $99 Multi-Location plan is not offered because one business has one Page.

## 7. Phone apps

The app can be added to a phone's home screen from the browser. There are no app-store apps: none was
built, and this computer has no Android or Apple tools. Before trying the stores:

- Google Play: a hosted web app can be packaged as a Trusted Web Activity. Needs a developer account.
- Apple: needs a Mac and a developer account. Apple often rejects apps that only wrap a website.
- Both have rules about selling subscriptions inside apps and about account deletion (already built).
  Read the current rules before deciding, because they change.

## Not done, on purpose

- No outside penetration test: only automated checks and an AI review.
- One sign-in, one location and one Page per business.
- HEIC photos (iPhone default) are refused with instructions.
