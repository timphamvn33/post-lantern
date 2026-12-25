import type { FormValues } from '@/app/profile-form'

export function readValues(form: FormData): FormValues {
  const text = (name: string) => String(form.get(name) ?? '')
  return {
    name: text('name'),
    type: text('type'),
    description: text('description'),
    services: text('services'),
    hours: text('hours'),
    tone: text('tone'),
    timezone: text('timezone'),
    topics: text('topics'),
    postingDays: form.getAll('postingDays').map(Number),
    postingTime: text('postingTime'),
    aiConsent: form.get('aiConsent') === 'on',
    notRestricted: form.get('notRestricted') === 'on',
  }
}

export function toProfileInput(v: FormValues) {
  return { ...v, topics: v.topics.split('\n').map((t) => t.trim()).filter(Boolean) }
}
