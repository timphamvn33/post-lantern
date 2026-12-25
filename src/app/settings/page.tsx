import { redirect } from 'next/navigation'
import { getProfile } from '@/business/profile'
import { getDb } from '@/db/client'
import { requireBusiness } from '@/web/current-user'
import { Nav } from '../nav'
import { ProfileForm } from '../profile-form'
import { saveProfile } from './actions'

export default async function SettingsPage() {
  const profile = (await getProfile(getDb(), await requireBusiness())) ?? redirect('/setup')
  const values = { ...profile, topics: profile.topics.join('\n'), aiConsent: true, notRestricted: true }
  return (
    <main>
      <Nav />
      <h1>Your business</h1>
      <ProfileForm action={saveProfile} initial={{ values, errors: {} }} />
    </main>
  )
}
