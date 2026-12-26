'use client'

import { useEffect, useRef, useState } from 'react'
import { useKept } from './kept'
import type { Day } from './plan-table'
import { PostEditor, type Box, type Media } from './post-editor'
import { useStatus } from './use-status'

type Props = {
  days: Day[]
  boxes: Box[]
  media: Media[]
  today: string
  ai: boolean
  messages: Record<string, string>
  approve: (form: FormData) => Promise<string>
  remove: (id: string) => Promise<string>
}

const COLUMNS = [['waiting', 'Waiting'], ['approved', 'Scheduled']] as const

const clock = (time: string) => {
  const hour = Number(time.slice(0, 2))
  return `${hour % 12 || 12}${time.slice(3) === '00' ? '' : `:${time.slice(3)}`}${hour < 12 ? 'am' : 'pm'}`
}

/** What is waiting and what is scheduled, day by day. A day's posts open in a pop-up, by time. */
export function ReviewTable({ days, boxes, media, today, ai, messages, approve, remove }: Props) {
  const period = useKept().period ?? 7
  const [open, setOpen] = useState<{ date: string; state: 'waiting' | 'approved'; id?: string } | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const { notice, say } = useStatus(messages, false)

  const shown = days.slice(0, period)
  const of = (date: string, state: Box['state']) =>
    boxes.filter((b) => b.date === date && b.state === state).sort((a, b) => a.time.localeCompare(b.time))
  // The pop-up follows its post, which a change may move to another day or back to waiting.
  const chosen = open ? boxes.find((b) => b.id === open.id && (b.state === 'waiting' || b.state === 'approved')) : undefined
  const date = chosen?.date ?? open?.date
  const state = (chosen?.state ?? open?.state) as 'waiting' | 'approved'
  const day = days.find((d) => d.date === date)
  const list = date ? of(date, state) : []

  useEffect(() => {
    if (open) dialog.current?.showModal()
  }, [open])

  return (
    <>
      <table className="review">
        <thead>
          <tr>
            <th scope="col">Day</th>
            {COLUMNS.map(([state, name]) => <th key={state} scope="col">{name}</th>)}
          </tr>
        </thead>
        <tbody>
          {shown.map((d) => (
            <tr key={d.date}>
              <th scope="row">{d.label}</th>
              {COLUMNS.map(([state, name]) => {
                const here = of(d.date, state)
                return (
                  <td key={state}>
                    {here.length > 0 && (
                      <button
                        type="button" className="cluster" data-state={state} aria-label={`${d.label}, ${name}: ${here.length}`}
                        onClick={() => setOpen({ date: d.date, state, id: here.length === 1 ? here[0].id : undefined })}
                      >
                        <strong>{here.length}</strong> {here.map((b) => clock(b.time)).join(', ')}
                      </button>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {notice && <p role="status">{notice}</p>}

      {open && (
        <dialog ref={dialog} className="planner" aria-label="Posts of the day" onClose={() => setOpen(null)}>
          <div className="row">
            <strong>{day?.label}: {state === 'waiting' ? 'waiting' : 'scheduled'}</strong>
            <button type="button" className="quiet" onClick={() => dialog.current?.close()}>Close</button>
          </div>
          <div className="plan-scroll">
            <table className="times">
              <thead>
                <tr>{list.map((b) => <th key={b.id} scope="col">{clock(b.time)}</th>)}</tr>
              </thead>
              <tbody>
                <tr>
                  {list.map((b) => (
                    <td key={b.id}>
                      <button
                        type="button" className="cluster" data-state={b.state} aria-pressed={b.id === chosen?.id}
                        aria-label={`Post at ${clock(b.time)}`} onClick={() => setOpen({ date: b.date, state, id: b.id })}
                      >
                        {b.message.slice(0, 24) || 'No words'}
                      </button>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          {chosen ? (
            <PostEditor
              key={chosen.id} box={chosen} date={chosen.date} time={chosen.time} days={period}
              last={shown.at(-1)!.date} today={today} media={media} ai={ai} messages={messages} approve={approve} remove={remove}
              done={(status) => { dialog.current?.close(); say(status) }}
            />
          ) : (
            <p className="note">Click a post to see it.</p>
          )}
        </dialog>
      )}
    </>
  )
}
