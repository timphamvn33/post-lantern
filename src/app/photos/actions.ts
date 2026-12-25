'use server'

import { revalidatePath } from 'next/cache'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { deletePhoto } from '@/photos/photos'
import { localStorage } from '@/photos/storage'
import { requireBusiness } from '@/web/current-user'

export async function removePhoto(form: FormData) {
  const ctx = await requireBusiness()
  await deletePhoto(getDb(), localStorage(getEnv().DATA_DIR), ctx, String(form.get('id') ?? ''))
  revalidatePath('/photos')
}
