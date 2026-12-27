import Link from 'next/link'
import { redirect } from 'next/navigation'
import { currentUser } from '@/web/current-user'

export default async function Home() {
  if (await currentUser()) redirect('/posts')
  return (
    <main className="hero">
      <p className="kicker">For local businesses</p>
      <h1>PostLantern</h1>
      <p className="lead">Posts for your business Page, written from your own photos. Nothing is published without your say: approve each post, or choose to have your plans posted for you.</p>
      <p><Link href="/signin" className="cta">Sign in</Link></p>
      <div className="steps">
        <div className="panel"><strong>1. Add your shop</strong>Your name and a few photos.</div>
        <div className="panel"><strong>2. Approve the week</strong>Read the drafts, change any words, tap approve.</div>
        <div className="panel"><strong>3. Stay active</strong>Posts go to your Page on the days you chose.</div>
      </div>
      <p className="note"><Link href="/privacy">Privacy policy</Link> <Link href="/terms">Terms</Link></p>
    </main>
  )
}
