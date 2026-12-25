'use server'

import { updateProfile } from '@/business/profile'
import { getDb } from '@/db/client'
import { requireBusiness } from '@/web/current-user'
import { readValues, toProfileInput } from '@/web/form-values'
import type { FormState } from '../profile-form'

export async function saveProfile(_state: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireBusiness()
  const values = readValues(form)
  const result = await updateProfile(getDb(), ctx, toProfileInput(values))
  return result.ok ? { values, errors: {}, saved: true } : { values, errors: result.errors }
}
