import type { FormValues } from '@/app/profile-form'

export function readValues(form: FormData): FormValues {
  const text = (name: string) => String(form.get(name) ?? '')
  return {
    name: text('name'),
    timezone: text('timezone'),
    aiConsent: form.get('aiConsent') === 'on',
    notRestricted: form.get('notRestricted') === 'on',
  }
}
