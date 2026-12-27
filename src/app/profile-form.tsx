'use client'

import { useActionState } from 'react'
import { US_TIMEZONES } from '@/business/options'

export type FormValues = { name: string; timezone: string; aiConsent: boolean; notRestricted: boolean }

export type FormState = { values: FormValues; errors: Record<string, string> }

type Props = {
  action: (state: FormState, form: FormData) => Promise<FormState>
  initial: FormState
  consentText: string
}

/** Only what is needed to start. When and how to post is set on the Posts page. */
export function ProfileForm({ action, initial, consentText }: Props) {
  // The state carries what was typed, so a mistake does not empty the form.
  const [{ values: v, errors }, submit, pending] = useActionState(action, initial)
  const error = (name: string) => errors[name] && <p role="alert">{errors[name]}</p>

  return (
    <form action={submit} key={JSON.stringify(v)}>
      <p><label>Business name <input name="name" defaultValue={v.name} required maxLength={80} /></label></p>
      {error('name')}
      {/* A refusal of the kind of business comes back under "type". */}
      {error('type')}
      <p>
        <label>Time zone{' '}
          <select name="timezone" defaultValue={v.timezone}>
            {US_TIMEZONES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
      </p>
      {error('timezone')}
      <p><label><input type="checkbox" name="aiConsent" defaultChecked={v.aiConsent} /> {consentText}</label></p>
      {error('aiConsent')}
      <p>
        <label>
          <input type="checkbox" name="notRestricted" defaultChecked={v.notRestricted} /> My business is not in
          alcohol, cannabis, medical or financial services.
        </label>
      </p>
      {error('notRestricted')}
      <button type="submit" disabled={pending}>Save</button>
    </form>
  )
}
