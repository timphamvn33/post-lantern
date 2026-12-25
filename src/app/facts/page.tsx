import { getProfile } from '@/business/profile'
import { getDb } from '@/db/client'
import { listFacts } from '@/facts/facts'
import { isActive, todayIn } from '@/facts/money'
import { requireBusiness } from '@/web/current-user'
import { Nav } from '../nav'
import { removeFact } from './actions'
import { FactForm } from './fact-form'

export default async function FactsPage() {
  const ctx = await requireBusiness()
  const [rows, profile] = await Promise.all([listFacts(getDb(), ctx), getProfile(getDb(), ctx)])
  const timezone = profile!.timezone
  return (
    <main>
      <Nav />
      <h1>Prices, offers and events</h1>
      <p>Posts may only state what you confirm here.</p>
      <FactForm />
      <ul className="cards">
        {rows.map((f) => (
          <li key={f.id} className="card">
            {f.kind}: {f.label}
            {f.amountCents !== null && ` $${(f.amountCents / 100).toFixed(2)}`}
            {f.amountOffCents !== null && ` $${(f.amountOffCents / 100).toFixed(2)} off`}
            {f.percentOff !== null && ` ${f.percentOff}% off`}
            {f.startsOn && ` from ${f.startsOn}`}
            {f.endsOn && ` until ${f.endsOn}`}
            {!isActive(f, timezone, new Date()) && <em> ({f.startsOn && f.startsOn > todayIn(timezone, new Date()) ? 'not started' : 'ended'})</em>}
            <form action={removeFact}>
              <input type="hidden" name="id" value={f.id} />
              <button type="submit">Delete</button>
            </form>
          </li>
        ))}
      </ul>
    </main>
  )
}
