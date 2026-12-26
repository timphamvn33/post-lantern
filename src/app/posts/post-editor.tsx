'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition, type FormEvent } from 'react'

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
  /** Published posts and missed ones cannot be changed from a table. */
  editable: boolean
  warnings: string[]
  /** Changes whenever what the owner sees changes. */
  version: string
}
export type Media = { id: string; label: string }

export const STATES: Record<Box['state'], string> = {
  planned: 'Planned', waiting: 'Waiting', approved: 'Approved', posted: 'Posted', problem: 'Problem', missed: 'Missed',
}

/** Answers that mean the box was saved. */
const SAVED = ['planned', 'writing', 'saved']

type Props = {
  box?: Box
  date: string
  time: string
  /** The period on screen and its last day. */
  days: number
  last: string
  today: string
  media: Media[]
  ai: boolean
  /** What to say for each status word the actions answer with. */
  messages: Record<string, string>
  done: (status: string) => void
  remove: (id: string) => Promise<string>
  /** Given where the post can be approved from the pop-up. */
  approve?: (form: FormData) => Promise<string>
}

/** The words, picture and time of one post, as shown in a pop-up. */
export function PostEditor({ box, date, time, days, last, today, media, ai, messages, done, remove, approve }: Props) {
  const router = useRouter()
  const [problem, setProblem] = useState('')
  const [saving, setSaving] = useState(false)
  const [busy, start] = useTransition()

  if (box && (!box.editable || box.writing)) {
    return (
      <>
        <p>{box.message}</p>
        <p className="note">{box.writing ? 'The AI is writing this one. It will be ready in a moment.' : 'This post can no longer be changed here.'}</p>
      </>
    )
  }

  const refuse = (status: string) => setProblem(messages[status] ?? 'That did not work. Try again.')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = new FormData(event.currentTarget)
    const approving = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'approve'
    setProblem('')
    if (approving) {
      const file = body.get('file')
      if (body.get('useAi') === 'on' || (file instanceof File && file.size > 0)) return setProblem('Press Save first, then approve.')
      return start(async () => {
        const status = await approve!(body)
        if (status === 'approved') done(status)
        else refuse(status)
      })
    }
    setSaving(true)
    try {
      const response = await fetch('/api/plan', { method: 'POST', body })
      // Anything but an answer means the sign-in has ended.
      if (!response.headers.get('content-type')?.includes('json')) return window.location.reload()
      const { status } = (await response.json()) as { status: string }
      // The pop-up stays open on a refusal, so nothing typed is lost.
      if (!SAVED.includes(status)) return refuse(status)
      done(status)
      router.refresh()
    } catch {
      setProblem('That did not save. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      {box?.failed && <p role="alert">The AI could not write this one. Try again, or write it yourself.</p>}
      <form onSubmit={submit}>
        <input type="hidden" name="days" value={days} />
        <input type="hidden" name="id" value={box?.id ?? ''} />
        <input type="hidden" name="version" value={box?.version ?? ''} />
        <label>Your words, or notes for the AI<textarea name="message" rows={4} maxLength={2000} defaultValue={box?.message} placeholder="Leave empty and the AI writes about the photo." /></label>
        {ai && <label><input type="checkbox" name="useAi" defaultChecked={!box || box.failed} /> Let the AI write it</label>}
        <label>
          Photo or video you have
          <select name="photoId" defaultValue={box ? (box.photoId ?? '') : (media[0]?.id ?? '')}>
            <option value="">None</option>
            {media.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            {/* A holiday picture belongs to its post, and is kept when that post is saved. */}
            {box?.photoId && !media.some((m) => m.id === box.photoId) && <option value={box.photoId}>The picture it has</option>}
          </select>
        </label>
        <label>Or upload a new one<input type="file" name="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" /></label>
        <label><input type="checkbox" name="rights" /> I have the right to use what I upload, and permission from anyone who can be recognised in it.</label>
        <div className="row add">
          <label>Date<input type="date" name="date" defaultValue={date} min={today} max={last} required /></label>
          <label>Time<input type="time" name="time" defaultValue={time} required /></label>
        </div>
        {approve && box && box.warnings.length > 0 && (
          <>
            <ul className="warnings">{box.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            {box.state === 'waiting' && <label><input type="checkbox" name="acknowledged" /> I have checked the warnings</label>}
          </>
        )}
        {approve && box?.state === 'approved' && <p className="note">If you change it, it needs your approval again.</p>}
        {problem && <p role="alert">{problem}</p>}
        <div className="row">
          {approve && box?.state === 'waiting' && <button type="submit" value="approve" disabled={busy || saving}>Approve</button>}
          <button type="submit" value="save" className={approve ? 'quiet' : undefined} disabled={busy || saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
      {box && (
        <button type="button" className="quiet" disabled={busy} onClick={() => start(async () => done(await remove(box.id)))}>
          Remove this post
        </button>
      )}
    </>
  )
}
