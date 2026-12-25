'use client'

import { useActionState } from 'react'
import { createFact, type FactFormState } from './actions'

export function FactForm() {
  const initial: FactFormState = { values: { kind: 'price' }, errors: {} }
  const [{ values: v, errors }, submit, pending] = useActionState(createFact, initial)

  return (
    <form action={submit} key={JSON.stringify(v)} className="columns">
      {Object.entries(errors).map(([name, message]) => <p key={name} role="alert">{message}</p>)}
      <p>
        <label>Kind{' '}
          <select name="kind" defaultValue={v.kind}>
            <option value="price">Price</option>
            <option value="discount">Offer or discount</option>
            <option value="event">Event</option>
            <option value="hours">Opening hours</option>
            <option value="other">Other</option>
          </select>
        </label>
      </p>
      <p><label>Name <input name="label" defaultValue={v.label} required maxLength={80} /></label></p>
      <p><label>Details<br /><textarea name="detail" defaultValue={v.detail} maxLength={500} /></label></p>
      <p><label>Price in dollars <input name="price" defaultValue={v.price} inputMode="decimal" /></label></p>
      <p><label>Dollars off <input name="dollarsOff" defaultValue={v.dollarsOff} inputMode="decimal" /></label></p>
      <p><label>Percent off <input name="percentOff" type="number" min={1} max={100} defaultValue={v.percentOff} /></label></p>
      <p><label>Starts <input name="startsOn" type="date" defaultValue={v.startsOn} /></label></p>
      <p><label>Ends <input name="endsOn" type="date" defaultValue={v.endsOn} /></label></p>
      <button type="submit" disabled={pending}>Add</button>
    </form>
  )
}
