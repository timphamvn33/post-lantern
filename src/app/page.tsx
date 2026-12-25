import Link from 'next/link'
import { redirect } from 'next/navigation'
import { currentUser } from '@/web/current-user'

export default async function Home() {
  if (await currentUser()) redirect('/posts')
  return (
    <main>
      <h1>FB Autopilot</h1>
      <p>Posts for your business Page, written from your own photos and offers. Nothing is published until you approve it.</p>
      <p><Link href="/signin">Sign in</Link></p>
      <p className="note"><Link href="/privacy">Privacy policy</Link> <Link href="/terms">Terms</Link></p>
    </main>
  )
}
