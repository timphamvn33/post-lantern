'use client'

import { useEffect, useOptimistic, useRef, useState } from 'react'
import { keep, useKept } from './kept'
import { PostEditor, STATES, type Box, type Media } from './post-editor'
import { useStatus } from './use-status'

export type Day = { date: string; label: string; reminder?: string }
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
const HOURS = Array.from({ length: 24 }, (_, h) => h)
const pad = (n: number) => String(n).padStart(2, '0')
const clock = (hour: number) => `${hour % 12 || 12}${hour < 12 ? 'am' : 'pm'}`

export function PlanTable({ days, boxes: saved, media, today, now, ai, messages, send, remove, move }: Props) {
  const editor = { media, today, ai, messages, remove }
  const { notice, say, busy: sending, start: startSending } = useStatus(messages, saved.some((b) => b.writing))
  // A dragged box is shown where it was dropped while the server is asked.
  const [boxes, moveNow] = useOptimistic(saved, (all, to: { id: string; date: string; hour: number }) =>
    all.map((b) => (b.id === to.id ? { ...b, date: to.date, time: `${pad(to.hour)}:${b.time.slice(3)}` } : b)),
  )
  const kept = useKept()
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
                          onClick={() => (box ? setOpen({ date: box.date, time: box.time, box }) : fill(day.date, h))}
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
      {notice && <p role="status">{notice}</p>}

      {open && (
        <dialog ref={dialog} className="planner" aria-label="Planned post" onClose={() => setOpen(null)}>
          <div className="row">
            <strong>{open.box ? STATES[open.box.state] : 'New post'}</strong>
            <button type="button" className="quiet" onClick={() => dialog.current?.close()}>Close</button>
          </div>
          <PostEditor
            key={open.box?.id ?? `${open.date} ${open.time}`} {...editor} box={open.box} date={open.date} time={open.time}
            days={period} last={shown.at(-1)!.date} done={(status) => { dialog.current?.close(); say(status) }}
          />
        </dialog>
      )}
    </>
  )
}
