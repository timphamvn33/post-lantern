import { getDb } from '@/db/client'
import { listFacts } from '@/facts/facts'
import { requireBusiness } from '@/web/current-user'
import { Nav } from '../nav'
import { removeFact } from './actions'
import { FactForm } from './fact-form'

export default async function FactsPage() {
  const rows = await listFacts(getDb(), await requireBusiness())
  return (
    <main>
      <Nav />
      <h1>Prices, offers and events</h1>
      <p>Posts may only state what you confirm here.</p>
      <FactForm />
      <ul>
        {rows.map((f) => (
          <li key={f.id}>
            {f.kind}: {f.label}
            {f.amountCents !== null && ` $${(f.amountCents / 100).toFixed(2)}`}
            {f.amountOffCents !== null && ` $${(f.amountOffCents / 100).toFixed(2)} off`}
            {f.percentOff !== null && ` ${f.percentOff}% off`}
            {f.startsOn && ` from ${f.startsOn}`}
            {f.endsOn && ` until ${f.endsOn}`}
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
