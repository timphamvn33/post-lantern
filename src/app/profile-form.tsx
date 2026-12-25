'use client'

import { useActionState } from 'react'
import { BUSINESS_TYPES, DAY_NAMES, TONES, US_TIMEZONES } from '@/business/options'

export type FormValues = {
  name: string
  type: string
  description: string
  services: string
  hours: string
  tone: string
  timezone: string
  topics: string
  postingDays: number[]
  postingTime: string
  aiConsent: boolean
  notRestricted: boolean
}

export type FormState = { values: FormValues; errors: Record<string, string>; saved?: boolean }

type Props = {
  action: (state: FormState, form: FormData) => Promise<FormState>
  initial: FormState
  consentText?: string
}

export function ProfileForm({ action, initial, consentText }: Props) {
  // The state carries what was typed, so a mistake does not empty the form.
  const [{ values: v, errors, saved }, submit, pending] = useActionState(action, initial)
  const error = (name: string) => errors[name] && <p role="alert">{errors[name]}</p>

  return (
    <form action={submit} key={JSON.stringify(v)} className="columns">
      {saved && <p role="status">Saved.</p>}
      <p><label>Business name <input name="name" defaultValue={v.name} required maxLength={80} /></label></p>
      {error('name')}
      <p>
        <label>Type{' '}
          <select name="type" defaultValue={v.type}>
            {BUSINESS_TYPES.map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
          </select>
        </label>
      </p>
      {error('type')}
      <p><label>Description<br /><textarea name="description" defaultValue={v.description} maxLength={500} /></label></p>
      {error('description')}
      <p><label>Services<br /><textarea name="services" defaultValue={v.services} maxLength={1000} /></label></p>
      {error('services')}
      <p><label>Opening hours <input name="hours" defaultValue={v.hours} maxLength={300} /></label></p>
      {error('hours')}
      <p>
        <label>Tone{' '}
          <select name="tone" defaultValue={v.tone}>
            {TONES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
      </p>
      <p>
        <label>Time zone{' '}
          <select name="timezone" defaultValue={v.timezone}>
            {US_TIMEZONES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
      </p>
      {error('timezone')}
      <p><label>Topics to post about, one per line<br /><textarea name="topics" defaultValue={v.topics} /></label></p>
      {error('topics')}
      <fieldset>
        <legend>Posting days</legend>
        {DAY_NAMES.map((day, i) => (
          <label key={day}>
            <input type="checkbox" name="postingDays" value={i} defaultChecked={v.postingDays.includes(i)} /> {day}{' '}
          </label>
        ))}
      </fieldset>
      {error('postingDays')}
      <p><label>Posting time <input type="time" name="postingTime" defaultValue={v.postingTime} /></label></p>
      {error('postingTime')}
      {consentText && (
        <>
          <p><label><input type="checkbox" name="aiConsent" defaultChecked={v.aiConsent} /> {consentText}</label></p>
          {error('aiConsent')}
          <p>
            <label>
              <input type="checkbox" name="notRestricted" defaultChecked={v.notRestricted} /> My business is not in
              alcohol, cannabis, medical or financial services.
            </label>
          </p>
          {error('notRestricted')}
        </>
      )}
      <button type="submit" disabled={pending}>Save</button>
    </form>
  )
}
