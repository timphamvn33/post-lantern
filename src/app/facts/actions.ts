'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getDb } from '@/db/client'
import { addFact, deleteFact } from '@/facts/facts'
import { parsePriceToCents } from '@/facts/money'
import { requireBusiness } from '@/web/current-user'

export type FactFormState = { values: Record<string, string>; errors: Record<string, string> }

export async function createFact(_state: FactFormState, form: FormData): Promise<FactFormState> {
  const ctx = await requireBusiness()
  const names = ['kind', 'label', 'detail', 'price', 'dollarsOff', 'percentOff', 'startsOn', 'endsOn']
  const values = Object.fromEntries(names.map((n) => [n, String(form.get(n) ?? '').trim()]))

  const amountCents = values.price ? parsePriceToCents(values.price) : undefined
  if (amountCents === null) return { values, errors: { amountCents: 'Enter one price, for example 35' } }

  const amountOffCents = values.dollarsOff ? parsePriceToCents(values.dollarsOff) : undefined
  if (amountOffCents === null) return { values, errors: { amountOffCents: 'Enter one amount, for example 10' } }

  const result = await addFact(getDb(), ctx, {
    kind: values.kind,
    label: values.label,
    detail: values.detail,
    amountCents,
    amountOffCents,
    percentOff: values.percentOff ? Number(values.percentOff) : undefined,
    startsOn: values.startsOn || undefined,
    endsOn: values.endsOn || undefined,
  })
  if (!result.ok) return { values, errors: result.errors }
  redirect('/facts')
}

export async function removeFact(form: FormData) {
  await deleteFact(getDb(), await requireBusiness(), String(form.get('id') ?? ''))
  revalidatePath('/facts')
}
