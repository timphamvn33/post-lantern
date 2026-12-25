'use server'

import { redirect } from 'next/navigation'
import { createBusiness } from '@/business/profile'
import { getDb } from '@/db/client'
import { requireUser } from '@/web/current-user'
import { readValues, toProfileInput } from '@/web/form-values'
import type { FormState } from '../profile-form'

export async function setUp(_state: FormState, form: FormData): Promise<FormState> {
  const { userId } = await requireUser()
  const values = readValues(form)
  const result = await createBusiness(getDb(), userId, {
    profile: toProfileInput(values),
    aiConsent: values.aiConsent,
    notRestricted: values.notRestricted,
  })
  if (!result.ok) return { values, errors: result.errors }
  redirect('/settings')
}
