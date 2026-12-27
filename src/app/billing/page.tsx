import { billing, getSubscription, planAllows, PLANS } from '@/billing/billing'
import { getDb } from '@/db/client'
import { requireBusiness } from '@/web/current-user'
import { Nav } from '../nav'
import { manage, subscribe } from './actions'

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requireBusiness()
  const enabled = billing() !== null
  const current = await getSubscription(getDb(), ctx)
  const paid = await planAllows(getDb(), ctx)
  const { status } = await searchParams
  return (
    <main>
      <Nav />
      <h1>Billing</h1>
      {status === 'thanks' && <p role="status">Thank you. Your plan appears here in a moment.</p>}
      {!enabled && <p>Billing is not set up yet. Nothing is charged.</p>}
      {paid && current?.plan && <p>Your plan: <strong>{PLANS[current.plan as keyof typeof PLANS]?.name}</strong>.</p>}
      {enabled && !paid && <p>Choose a plan to have posts drafted and published.</p>}
      {enabled && !paid && (
        <ul className="cards">
          {Object.entries(PLANS).map(([id, plan]) => (
            <li key={id} className="card">
              <p><strong>{plan.name}</strong>: ${plan.price} a month, up to {plan.postsPerWeek} drafted posts a week.</p>
              <form action={subscribe}>
                <input type="hidden" name="plan" value={id} />
                <button type="submit">Choose {plan.name}</button>
              </form>
            </li>
          ))}
        </ul>
      )}
      {current && <form action={manage}><button type="submit">Change card, plan or cancel</button></form>}
    </main>
  )
}
