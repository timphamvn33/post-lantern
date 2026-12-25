import { redirect } from 'next/navigation'
import { AI_CONSENT_TEXT } from '@/business/consent'
import { findBusinessId, requireUser } from '@/web/current-user'
import { ProfileForm, type FormValues } from '../profile-form'
import { setUp } from './actions'

const EMPTY: FormValues = {
  name: '', type: 'salon', description: '', services: '', hours: '', tone: 'friendly',
  timezone: 'America/New_York', topics: '', postingDays: [1, 3, 5], postingTime: '10:00',
  aiConsent: false, notRestricted: false,
}

export default async function SetupPage() {
  const { userId } = await requireUser()
  if (await findBusinessId(userId)) redirect('/settings')
  return (
    <main>
      <h1>Set up your business</h1>
      <ProfileForm action={setUp} initial={{ values: EMPTY, errors: {} }} consentText={AI_CONSENT_TEXT} />
    </main>
  )
}
