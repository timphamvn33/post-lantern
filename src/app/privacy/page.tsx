import { getEnv } from '@/env'

export const metadata = { title: 'Privacy policy - PostLantern' }

export default function PrivacyPage() {
  const contact = getEnv().SUPPORT_EMAIL
  return (
    <main>
      <h1>Privacy policy</h1>
      <p>Last updated December 26, 2026.</p>
      <h2>What we collect</h2>
      <ul>
        <li>Your email address, used to sign you in and to send you reminders.</li>
        <li>Business details, prices, offers, events, photos and videos that you give us. Location data is removed from photos and videos.</li>
        <li>When you connect a Facebook Page: the Page name and ID, your app-specific Facebook user ID, and access tokens. Tokens are stored encrypted. Facebook also lets us see your business portfolio; we use that only to find your Pages.</li>
        <li>If you turn on the inbox: comments and messages sent to your Page, and the name and ID Facebook gives us for who wrote them.</li>
        <li>If you subscribe: your subscription status. Card details go to Stripe and never reach us.</li>
      </ul>
      <h2>What we use it for</h2>
      <p>To write drafts, publish the posts you approve (or, if you turn that on, the plans you send without asking), draft replies, and run your account. We do not sell your data and do not use it for advertising.</p>
      <h2>Who receives it</h2>
      <ul>
        <li>Google, our AI provider (Gemini), receives business details, offers, photos, and (with the inbox) comment and message text, to write drafts. For holiday posts it also receives your type of business, to make a picture. Google keeps them for a limited time to detect misuse. On Google&apos;s free service, Google may also use them to improve its products and people at Google may read them; on its paid service it does not. You agree to this first and can withdraw it under Account.</li>
        <li>Meta (Facebook) receives the replies you approve, and the posts you approve or set to be posted without asking.</li>
        <li>Our email, payment and hosting providers, only to run the service. Data is stored in the United States.</li>
      </ul>
      <h2>How long we keep it</h2>
      <p>Until you delete it or your account. Sign-in records are removed after about a day, and comments and messages after 90 days.</p>
      <h2>Deleting your data</h2>
      <ul>
        <li>Disconnect your Page to delete the Facebook tokens.</li>
        <li>Delete your account under Account. This removes your business, photos and posts from our systems. Posts already on your Page stay there.</li>
        <li>Removing the app in your Facebook settings can send us a deletion request, which removes the Facebook data we hold.</li>
      </ul>
      <h2>Contact</h2>
      <p>{contact ? <a href={`mailto:${contact}`}>{contact}</a> : 'A contact address will be published before launch.'}</p>
    </main>
  )
}
