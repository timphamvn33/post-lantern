'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useOptimistic, useRef, useState, useSyncExternalStore, useTransition, type FormEvent } from 'react'

export type Day = { date: string; label: string; reminder?: string }
export type Box = {
  id: string
  date: string
  time: string
  state: 'planned' | 'waiting' | 'approved' | 'posted' | 'problem' | 'missed'
  message: string
  photoId: string | null
  /** The AI is still writing it. */
  writing: boolean
  /** The AI could not write it. */
  failed: boolean
  /** Published posts and missed ones cannot be changed from the table. */
  editable: boolean
}
export type Media = { id: string; label: string }

type Props = {
  days: Day[]
  boxes: Box[]
  media: Media[]
  today: string
  now: string
  ai: boolean
  /** What to say for each status word the actions answer with. */
  messages: Record<string, string>
  send: (form: FormData) => Promise<string>
  remove: (id: string) => Promise<string>
  move: (id: string, date: string, hour: number, days: number) => Promise<string>
}

const PERIODS: [number, string][] = [[7, '1 week'], [14, '2 weeks'], [30, '1 month']]
const STATES: Record<Box['state'], string> = {
  planned: 'Planned', waiting: 'Waiting', approved: 'Approved', posted: 'Posted', problem: 'Problem', missed: 'Missed',
}
/** Answers that mean the box was saved. */
const SAVED = ['planned', 'writing', 'saved']
const HOURS = Array.from({ length: 24 }, (_, h) => h)
type Kept = { period?: number; off?: string[]; allHours?: boolean; picked?: string }
const read = () => sessionStorage.getItem('plan') ?? '{}'
const subscribe = (changed: () => void) => {
  window.addEventListener('plan', changed)
  return () => window.removeEventListener('plan', changed)
}
const keep = (change: Kept) => {
  sessionStorage.setItem('plan', JSON.stringify({ ...JSON.parse(read()), ...change }))
  window.dispatchEvent(new Event('plan'))
}
const pad = (n: number) => String(n).padStart(2, '0')
const clock = (hour: number) => `${hour % 12 || 12}${hour < 12 ? 'am' : 'pm'}`

export function PlanTable({ days, boxes: saved, media, today, now, ai, messages, send, remove, move }: Props) {
  const router = useRouter()
  // A message at the top of the page is newer than this table's own.
  const topMessage = useSearchParams().has('status')
  const [notice, setNotice] = useState('')
  const [problem, setProblem] = useState('')
  const [saving, setSaving] = useState(false)
  const [sending, startSending] = useTransition()
  // A dragged box is shown where it was dropped while the server is asked.
  const [boxes, moveNow] = useOptimistic(saved, (all, to: { id: string; date: string; hour: number }) =>
    all.map((b) => (b.id === to.id ? { ...b, date: to.date, time: `${pad(to.hour)}:${b.time.slice(3)}` } : b)),
  )
  // The page is redrawn after every action, so the owner's choices are kept for the visit.
  const kept = JSON.parse(useSyncExternalStore(subscribe, read, () => '{}')) as Kept
  const period = kept.period ?? 7
  const off = kept.off ?? []
  const allHours = kept.allHours ?? false
  // Late at night today has no hour left, so a phone starts on tomorrow.
  const first = Number(now.slice(0, 2)) >= 22 ? days[1].date : today
  const picked = kept.picked && kept.picked >= today ? kept.picked : first
  const [open, setOpen] = useState<{ date: string; time: string; box?: Box } | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (open) dialog.current?.showModal()
  }, [open])

  // While the AI is writing, look again every few seconds.
  const writing = boxes.some((b) => b.writing)
  useEffect(() => {
    if (!writing) return
    const timer = setInterval(() => router.refresh(), 2500)
    return () => clearInterval(timer)
  }, [writing, router])

  const say = (status: string) => {
    // Shown together with the refreshed lists, not before them.
    startSending(() => setNotice(messages[status] ?? ''))
    // An older message at the top of the page would only confuse.
    if (window.location.search) router.replace('/posts', { scroll: false })
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = new FormData(event.currentTarget)
    setSaving(true)
    setProblem('')
    try {
      const response = await fetch('/api/plan', { method: 'POST', body })
      // Anything but an answer means the sign-in has ended.
      if (!response.headers.get('content-type')?.includes('json')) return window.location.reload()
      const { status } = (await response.json()) as { status: string }
      // The pop-up stays open on a refusal, so nothing typed is lost.
      if (!SAVED.includes(status)) return setProblem(messages[status] ?? 'That did not save. Try again.')
      dialog.current?.close()
      say(status)
      router.refresh()
    } catch {
      setProblem('That did not save. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  const shown = days.slice(0, period)
  const dates = new Set(shown.map((d) => d.date))
  const hourOf = (time: string) => Number(time.slice(0, 2))
  // Nothing is hidden: a post outside the usual hours shows all of them.
  const outside = boxes.some((b) => dates.has(b.date) && (hourOf(b.time) < 8 || hourOf(b.time) > 22))
  const hours = allHours || outside ? HOURS : HOURS.slice(8, 23)

  const movable = (box?: Box) => !!box && !box.writing && (box.state === 'planned' || box.state === 'waiting' || (box.state === 'problem' && box.failed))

  function drop(id: string, date: string, hour: number) {
    const box = boxes.find((b) => b.id === id)
    if (!box || (box.date === date && hourOf(box.time) === hour)) return
    startSending(async () => {
      moveNow({ id, date, hour })
      say(await move(id, date, hour, period))
    })
  }

  const fill = (date: string, hour: number) => {
    setProblem('')
    // In the hour now running, the next few minutes are the earliest that can be chosen.
    const soon = `${pad(hour)}:${pad(Math.min(59, Number(now.slice(3)) + 5))}`
    setOpen({ date, time: date === today && hour === hourOf(now) ? soon : `${pad(hour)}:00` })
  }

  return (
    <>
      <div className="row periods" role="group" aria-label="How far ahead">
        {PERIODS.map(([n, label]) => (
          <button key={n} type="button" className="quiet" aria-pressed={period === n} onClick={() => keep({ period: n })}>
            {label}
          </button>
        ))}
        {!outside && (
          <button type="button" className="quiet" onClick={() => keep({ allHours: !allHours })}>
            {allHours ? 'Show 8am to 10pm' : 'Show all hours'}
          </button>
        )}
      </div>

      <div className="plan-scroll">
        <table className="plan">
          <thead>
            <tr>
              <th scope="col">Day</th>
              {hours.map((h) => <th key={h} scope="col">{clock(h)}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((day) => {
              const on = !off.includes(day.date)
              return (
                <tr key={day.date} data-off={!on || undefined} data-picked={picked === day.date || undefined}>
                  <th scope="row">
                    <input
                      type="checkbox" checked={on} aria-label={`Include ${day.label}`}
                      onChange={() => keep({ off: on ? [...off, day.date] : off.filter((d) => d !== day.date) })}
                    />
                    <button type="button" className="day" onClick={() => keep({ picked: day.date })}>
                      {day.label}
                    </button>
                    {day.reminder && <span className="note">{day.reminder}</span>}
                  </th>
                  {hours.map((h) => {
                    const here = boxes.filter((b) => b.date === day.date && hourOf(b.time) === h)
                    const box = here[0]
                    const past = day.date === today && h < hourOf(now)
                    const word = box && (box.writing ? 'Writing…' : box.failed ? 'Not written' : STATES[box.state])
                    const name = `${day.label}, ${clock(h)}${word ? `, ${word}` : ''}`
                    const target = on && !box && !past
                    return (
                      <td
                        key={h} data-hour={clock(h)}
                        onDragOver={target ? (e) => e.preventDefault() : undefined}
                        onDrop={target ? (e) => { e.preventDefault(); drop(e.dataTransfer.getData('text/plain'), day.date, h) } : undefined}
                      >
                        <button
                          type="button" className="slot" aria-label={name} title={box?.message || undefined}
                          data-state={box?.failed ? 'problem' : box?.state} data-writing={box?.writing || undefined}
                          disabled={!on || (!box && past)}
                          draggable={on && movable(box)}
                          onDragStart={(e) => e.dataTransfer.setData('text/plain', box!.id)}
                          onClick={() => { if (box) { setProblem(''); setOpen({ date: box.date, time: box.time, box }) } else fill(day.date, h) }}
                        >
                          {word}{here.length > 1 && ` +${here.length - 1}`}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <p className="note">Drag a planned post to another box to change its time.</p>
      <form action={(form) => startSending(async () => say(await send(form)))} className="plain">
        <input type="hidden" name="days" value={period} />
        {off.map((d) => <input key={d} type="hidden" name="off" value={d} />)}
        <button type="submit" disabled={sending}>Send the plan</button>
      </form>
      {notice && !topMessage && <p role="status">{notice}</p>}

      {open && (
        <dialog ref={dialog} className="planner" aria-label="Planned post" onClose={() => setOpen(null)}>
          <div className="row">
            <strong>{open.box ? STATES[open.box.state] : 'New post'}</strong>
            <button type="button" className="quiet" onClick={() => dialog.current?.close()}>Close</button>
          </div>
          {open.box && (!open.box.editable || open.box.writing) ? (
            <>
              <p>{open.box.message}</p>
              <p className="note">{open.box.writing ? 'The AI is writing this one. It will be ready in a moment.' : 'This post can no longer be changed here.'}</p>
            </>
          ) : (
            <>
              {open.box?.failed && <p role="alert">The AI could not write this one. Try again, or write it yourself.</p>}
              <form onSubmit={save}>
                <input type="hidden" name="days" value={period} />
                <input type="hidden" name="id" value={open.box?.id ?? ''} />
                <label>Your words, or notes for the AI<textarea name="message" rows={4} maxLength={2000} defaultValue={open.box?.message} placeholder="Leave empty and the AI writes about the photo." /></label>
                {ai && <label><input type="checkbox" name="useAi" defaultChecked={!open.box || open.box.failed} /> Let the AI write it</label>}
                <label>
                  Photo or video you have
                  <select name="photoId" defaultValue={open.box ? (open.box.photoId ?? '') : (media[0]?.id ?? '')}>
                    <option value="">None</option>
                    {media.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    {/* A holiday picture belongs to its post, and is kept when that post is saved. */}
                    {open.box?.photoId && !media.some((m) => m.id === open.box!.photoId) && <option value={open.box.photoId}>The picture it has</option>}
                  </select>
                </label>
                <label>Or upload a new one<input type="file" name="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" /></label>
                <label><input type="checkbox" name="rights" /> I have the right to use what I upload, and permission from anyone who can be recognised in it.</label>
                <div className="row add">
                  <label>Date<input type="date" name="date" defaultValue={open.date} min={today} max={shown.at(-1)!.date} required /></label>
                  <label>Time<input type="time" name="time" defaultValue={open.time} required /></label>
                </div>
                {problem && <p role="alert">{problem}</p>}
                <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
              </form>
              {open.box && (
                <button
                  type="button" className="quiet" disabled={sending}
                  onClick={() => {
                    const id = open.box!.id
                    dialog.current?.close()
                    startSending(async () => say(await remove(id)))
                  }}
                >
                  Remove this post
                </button>
              )}
            </>
          )}
        </dialog>
      )}
    </>
  )
}
