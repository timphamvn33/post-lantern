import Link from 'next/link'
import type { ReactNode } from 'react'
import { getProfile } from '@/business/profile'
import { TONES, US_TIMEZONES } from '@/business/options'
import { getWriter } from '@/ai'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { getConnection } from '@/meta/connect'
import { listPhotos } from '@/photos/photos'
import { HOLIDAYS, upcoming } from '@/posts/holidays'
import { listPosts, postVersion, type Post } from '@/posts/posts'
import { requireBusiness } from '@/web/current-user'
import { Nav } from '../nav'
import {
  anotherPicture, saveHolidays, approve, removePhoto, approveClean, cancel, changeOnPage, deleteOnPage, rewrite, save,
  approveBox, moveBox, removePlanned, saveAutoApprove, saveSettings, sendNow, sendThePlan, startAgain, stopAll,
} from './actions'
import { AiSubmit } from './ai-submit'
import { ShareButton } from './share-button'
import { Section } from './section'
import { todayIn } from '@/facts/money'
import { postsPerWeek } from '@/billing/billing'
import { PLAN_DAYS, planWindow, reminderFor, reminders, weekCounts } from '@/posts/plan'
import { mondayOf, timeIn } from '@/posts/time'
import { PlanTable } from './plan-table'
import type { Box } from './post-editor'
import { ReviewTable } from './review-table'

const MESSAGES: Record<string, string> = {
  planned: 'Saved in your plan. Press "Send the plan" when you are ready.',
  writing: 'Saved. The AI is writing it now, and you can carry on.',
  moved: 'Moved.',
  not_ready: 'Not sent yet: a post is still being written, or the AI could not write it. Open that box.',
  sent: 'Your plan is under Approve and schedule. Approve each post when you are happy.',
  sent_approved: 'Your plan is sent. Posts with nothing to check are approved; any others are waiting for you.',
  nothing_to_send: 'There is nothing to send. Fill a box in a ticked day first.',
  auto_on: 'From now on, plans you send are posted without asking. Posts with warnings still wait for you.',
  auto_off: 'You will be asked to approve each post again. Posts already approved stay approved.',
  plan_window: 'Choose a date in the period on screen.',
  plan_time: 'Choose a time.',
  plan_past: 'That time has passed. Choose a later one.',
  plan_empty: 'Write something, or let the AI write it.',
  plan_taken: 'That hour already has a post.',
  plan_week_full: 'Your plan has no posts left for that week.',
  plan_not_found: 'That post can no longer be changed.',
  plan_no_ai: 'No AI writer is set up. Write the post yourself.',
  plan_no_consent: 'To use the AI writer, open Account and click "I agree" first.',
  plan_ai_limit: 'You have used all the AI drafts for today. Try again tomorrow, or write the post yourself.',
  plan_ai_failed: 'The AI could not write this one. Try again or write it yourself.',
  settings_saved: 'Saved.',
  settings_invalid: 'Check the tone and time zone, then save again.',
  approved: 'Approved.',
  needs_decision: 'Read the warnings, then tick the box to approve.',
  held: 'This post has no text or is too long. Change the words.',
  added: 'Photo added.',
  video_added: 'Video added.',
  video_length: 'Use a video between 3 and 90 seconds.',
  video_limit: 'You have 20 videos, the most allowed. Delete one first.',
  rights: 'Confirm that you have the right to use this photo.',
  limit: 'You have 200 photos, the most allowed. Delete some first.',
  too_large: 'That file is too large. A photo can be 10 MB, a video 50 MB.',
  unsupported: 'Use a JPEG, PNG or WebP photo, or an MP4 or MOV video.',
  heic: 'iPhone HEIC photos are not supported yet. On your iPhone choose Settings, Camera, Formats, Most Compatible, or send a JPEG.',
  rate_limited: 'Too many uploads. Try again in an hour.',
  too_late: 'Its time has passed.',
  bad_date: 'Choose today or a later day.',
  saved: 'Saved. It needs approval again.',
  cancelled: 'Removed.',
  published: 'Published to your Page.',
  retry: 'Facebook is busy. We will try again shortly.',
  unknown: 'Facebook did not answer. We will check your Page before doing anything else.',
  failed: 'Facebook refused the post.',
  skipped: 'Not sent. Check whether posting is stopped.',
  expired: 'Its time has passed.',
  updated_on_page: 'Updated on your Page.',
  deleted_on_page: 'Deleted from your Page.',
  no_connection: 'Connect your Facebook Page first.',
  unchanged: 'Facebook said yes, but your Page still shows the old words. Use "Open on Facebook" to change it there.',
  change_refused: 'Facebook refused that change, and your Page is as it was.',
  not_allowed: 'Facebook says PostLantern may not change that post. Open Facebook Page and click "Connect again".',
  no_ai: 'No AI writer is set up. Untick the box and write the post yourself.',
  no_consent: 'To use the AI writer, open Account and click "I agree" first.',
  ai_limit: 'You have used all the AI drafts for today. Try again tomorrow, or write the post yourself.',
  ai_failed: 'The AI could not write this one. Try again or write it yourself.',
  added_drafted: 'Photo added and a draft written. Read it under Approve and schedule.',
  added_ai_failed: 'Photo added. The AI could not write a post just now: fill a box in the table to try again.',
  added_no_consent: 'Photo added. To have the AI write posts, open Account and click "I agree".',
  added_ai_limit: 'Photo added. You have used all the AI drafts for today.',
  added_no_plan: 'Photo added. Choose a plan under Billing to have posts written.',
  added_no_ai: 'Photo added.',
  holidays_saved: 'Holidays saved. Nothing to draft yet: each post is drafted a week before the date shown.',
  holiday_drafted: 'Holidays saved, and a holiday post is waiting for you to check.',
  holiday_picture: 'Google could not make the picture. AI pictures need billing turned on in Google AI Studio.',
  holiday_text: 'The AI could not write the holiday post. Save your holidays again in a few minutes.',
  holiday_no_consent: 'Holidays saved. To have posts drafted, agree to AI use under Account.',
  holiday_ai_limit: 'Holidays saved. Today\'s AI limit is used up, so drafting will continue tomorrow.',
  stopped: 'Posting is stopped. Nothing will be published.',
  changed: 'This post changed after you opened the page. Read it again, then approve.',
  no_plan: 'Choose a plan under Billing first.',
  started: 'Posting is on again.',
  not_found: 'That post can no longer be changed.',
}

const WAITING = ['PENDING_APPROVAL', 'HELD']

const STATES: Record<string, string> = {
  DRAFT: 'Draft', PENDING_APPROVAL: 'Needs approval', HELD: 'Held', APPROVED: 'Scheduled',
  PUBLISHING: 'Publishing', UNKNOWN: 'Checking', FAILED: 'Failed', PUBLISHED: 'Live', EXPIRED: 'Expired',
}

export default async function PostsPage({ searchParams }: { searchParams: Promise<{ status?: string; open?: string; code?: string }> }) {
  const ctx = await requireBusiness()
  const db = getDb()
  const [profile, connection, photos, waiting, scheduled, problems, published] = await Promise.all([
    getProfile(db, ctx),
    getConnection(db, ctx),
    listPhotos(db, ctx),
    // Latest date first, so a post just added is at the top.
    listPosts(db, ctx, WAITING, true),
    listPosts(db, ctx, ['APPROVED', 'PUBLISHING']),
    listPosts(db, ctx, ['FAILED', 'UNKNOWN']),
    listPosts(db, ctx, ['PUBLISHED'], true),
  ])
  const expired = await listPosts(db, ctx, ['EXPIRED'], true)
  const { status, open: openId, code } = await searchParams
  // Boxes filled but not yet sent.
  const drafts = await listPosts(db, ctx, ['DRAFT'])
  const inUse = [...drafts, ...waiting, ...scheduled, ...published]
  // Holiday pictures are for their own post: they are not offered for others.
  const own = photos.filter((p) => !p.generated)
  const generated = new Set(photos.filter((p) => p.generated).map((p) => p.id))
  const unused = own.filter((p) => !inUse.some((post) => post.photoId === p.id)).length
  const when = new Intl.DateTimeFormat('en-US', {
    timeZone: profile!.timezone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })

  const today = todayIn(profile!.timezone, new Date())
  const time = timeIn(profile!.timezone, new Date())
  const month = planWindow(profile!.timezone, Math.max(...PLAN_DAYS))
  const short = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
  const label = (date: string) => short.format(new Date(`${date}T12:00:00Z`))
  const boxes: Box[] = ([
    [drafts, 'planned'], [waiting, 'waiting'], [scheduled, 'approved'], [published, 'posted'], [problems, 'problem'], [expired, 'missed'],
  ] as const).flatMap(([list, state]) =>
    list.map((post) => ({
      id: post.id,
      writing: Boolean(post.writingAt),
      failed: Boolean(post.error) && post.status !== 'PUBLISHED',
      date: todayIn(profile!.timezone, post.scheduledAt),
      time: timeIn(profile!.timezone, post.scheduledAt),
      state,
      message: post.message,
      photoId: post.photoId,
      warnings: post.warnings.map((w) => w.text),
      version: postVersion(post),
      editable: state === 'planned' || state === 'waiting' || state === 'approved',
    })),
  )
  const planDays = month.map((date) => ({ date, label: label(date), reminder: reminderFor(date) }))
  const media = own.map((p, i) => ({ id: p.id, label: `${p.kind === 'video' ? 'Video' : 'Photo'} ${own.length - i}, added ${when.format(p.createdAt)}` }))
  const [limit, counts, due] = await Promise.all([postsPerWeek(db, ctx), weekCounts(db, ctx), reminders(db, ctx)])
  const approvedOnce = [...scheduled, ...published, ...expired].some((post) => post.approvedAt)
  // A section the last action spoke about is opened, so the result is in view.
  const about = (...names: string[]) => names.some((name) => status === name || status?.startsWith(`${name}_`))
  const dayOf = (date: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${date}T12:00:00Z`))

  const videos = new Set(photos.filter((p) => p.kind === 'video').map((p) => p.id))
  const show = (mediaId: string, label: string) =>
    videos.has(mediaId) ? (
      <video src={`/api/photos/${mediaId}`} aria-label={label} controls preload="metadata" playsInline />
    ) : (
      // Private route: the image optimiser would fetch it without the session.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={`/api/photos/${mediaId}`} alt={label} width={200} />
    )
  const picture = (post: Post) =>
    post.photoId && show(post.photoId, videos.has(post.photoId) ? 'Video for this post' : 'Photo for this post')
  const head = (post: Post, at = post.scheduledAt) => (
    <p className="card-head">
      <strong>{when.format(at)}</strong>
      <span className="chip" data-state={post.status}>{STATES[post.status] ?? post.status}</span>
    </p>
  )
  const id = (post: Post) => <input type="hidden" name="id" value={post.id} />

  // Browsers that cannot size a text box to its words get a row for about every 32 characters.
  const rows = (text: string) => Math.max(4, text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 32)), 0))

  /** A post folded up to its first two lines. Opening it shows everything that can be done with it. */
  const card = (post: Post, body: ReactNode, at = post.scheduledAt, open = false) => (
    <li key={post.id} className="card" data-state={post.status}>
      <details open={open || post.id === openId || undefined}>
        <summary>
          {head(post, at)}
          <span className="peek">
            {post.photoId && !videos.has(post.photoId) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/photos/${post.photoId}`} alt="" />
            )}
            <span className="excerpt">{post.message}</span>
          </span>
          {post.photoId && videos.has(post.photoId) && <span className="note">With a video</span>}
          {post.photoId && generated.has(post.photoId) && <span className="note">AI picture</span>}
          {post.warnings.length > 0 && <span className="note">{post.warnings.length} to check</span>}
        </summary>
        {picture(post)}
        {body}
      </details>
    </li>
  )

  const editor = (post: Post, open = false) => {
    const approvable = post.status !== 'APPROVED' && post.status !== 'UNKNOWN'
    return card(post, (
      <>
        {/* One form, so that approving takes the words as they are on screen. */}
        <form action={save}>
          {id(post)}
          <input type="hidden" name="version" value={postVersion(post)} />
          <label>
            Date
            {/* A post whose day has gone by can still be saved as it is. */}
            <input
              type="date" name="date" key={post.scheduledAt.toISOString()} required
              defaultValue={todayIn(profile!.timezone, post.scheduledAt)}
              min={todayIn(profile!.timezone, post.scheduledAt) < today ? todayIn(profile!.timezone, post.scheduledAt) : today}
            />
          </label>
          <label>Text<textarea name="message" defaultValue={post.message} rows={rows(post.message)} maxLength={2000} key={post.message} /></label>
          {post.writingAt && <p className="note">The AI is writing this one.</p>}
          {post.error && <p role="alert">{post.error}</p>}
          {post.warnings.length > 0 && (
            <ul className="warnings">
              {post.warnings.map((w, i) => (
                <li key={i}>{w.level === 'block' ? 'Held: ' : 'Check: '}{w.text}</li>
              ))}
            </ul>
          )}
          {approvable && post.warnings.some((w) => w.level === 'warn') && (
            <label><input type="checkbox" name="acknowledged" /> I have checked the warnings</label>
          )}
          <div className="row">
            {approvable && <button type="submit" formAction={approve}>{post.status === 'FAILED' ? 'Approve again' : 'Approve'}</button>}
            {approvable && connection && !post.warnings.some((w) => w.level === 'block') && (
              <button type="submit" formAction={sendNow}>Publish now</button>
            )}
            <button type="submit" className="quiet">Save changes</button>
          </div>
        </form>
        {post.status !== 'UNKNOWN' && post.status !== 'PUBLISHING' && (
          <div className="row">
            <form action={rewrite}>{id(post)}<AiSubmit className="quiet">Write it again</AiSubmit></form>
            {post.source === 'holiday' && <form action={anotherPicture}>{id(post)}<AiSubmit className="quiet">New picture</AiSubmit></form>}
            <form action={cancel}>{id(post)}<button type="submit" className="quiet">Remove</button></form>
          </div>
        )}
      </>
    ), post.scheduledAt, open)
  }

  return (
    <main>
      <Nav />
      <h1>Posts planned</h1>
      {status && Object.hasOwn(MESSAGES, status) && (
        <p role="status">{MESSAGES[status]}{code && /^\d{1,6}$/.test(code) && ` (Facebook code ${code})`}</p>
      )}
      <div className="stats">
        <div><strong>{drafts.length}</strong><span>planned</span></div>
        <div><strong>{waiting.length}</strong><span>to review</span></div>
        <div><strong>{scheduled.length}</strong><span>scheduled</span></div>
        <div><strong>{published.length}</strong><span>published</span></div>
      </div>
      {status === 'approved' && !profile!.autoApprove && <p className="note">Tired of approving? You can turn on posting without asking, under Add posts by schedule.</p>}
      {due.waiting.length > 0 && <p role="alert">{due.waiting.length} post(s) due within a day are not approved, and will not be posted unless you approve them.</p>}
      {profile!.autoApprove && due.going.length > 0 && <p className="note">{due.going.length} post(s) will be posted within a day.</p>}
      {getEnv().AI_FAKE && <p className="note">Practice mode: drafts are samples, not written by AI.</p>}
      {!connection && <p>No Facebook Page yet. <Link href="/connect">Connect your Page</Link>.</p>}
      {profile!.stoppedAt ? (
        <form action={startAgain}>
          <p role="alert">Posting is stopped.</p>
          <button type="submit">Start posting again</button>
        </form>
      ) : (
        <form action={stopAll} className="plain">
          <button type="submit" className="quiet">Stop posting and cancel everything waiting</button>
        </form>
      )}

      <Section name="plan" title="Add posts by schedule" startOpen>
        {/* The key redraws the fields with what was saved. */}
        <form action={saveSettings} key={`${profile!.tone} ${profile!.timezone}`}>
          <div className="row add">
            <label>
              Time zone
              <select name="timezone" defaultValue={profile!.timezone}>
                {US_TIMEZONES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
            <label>
              Tone
              <select name="tone" defaultValue={profile!.tone}>
                {TONES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
            <button type="submit" className="quiet">Save</button>
          </div>
        </form>
        {(approvedOnce || profile!.autoApprove) && (
          <form action={saveAutoApprove} className="plain" key={String(profile!.autoApprove)}>
            <label>
              <input type="checkbox" name="auto" defaultChecked={profile!.autoApprove} /> Post my plans without asking me
            </label>
            <p className="note">AI words can then go on your Page before you read them. Posts with warnings still wait for you.</p>
            <button type="submit" className="quiet">Save choice</button>
          </form>
        )}
        {limit !== undefined && (
          <p className="note">
            {[...new Set(month.slice(0, 14).map(mondayOf))].slice(0, 2).map((week) => `Week of ${label(week)}: ${counts[week] ?? 0} of ${limit} posts`).join('. ')}
          </p>
        )}
        <PlanTable
          days={planDays}
          boxes={boxes}
          media={media}
          today={today}
          now={time}
          ai={getWriter() !== null}
          messages={MESSAGES}
          send={sendThePlan}
          remove={removePlanned}
          move={moveBox}
        />
      </Section>

      <Section name="waiting" title={`Approve and schedule (${waiting.length} waiting)`} startOpen>
        <ReviewTable
          days={planDays}
          boxes={boxes}
          media={media}
          today={today}
          ai={getWriter() !== null}
          messages={MESSAGES}
          approve={approveBox}
          remove={removePlanned}
        />
        <div className="row">
          {waiting.some((p) => p.warnings.length === 0) && (
            <form action={approveClean}>
              {waiting.filter((p) => p.warnings.length === 0).map((p) => (
                <input key={p.id} type="hidden" name="post" value={`${p.id}:${postVersion(p)}`} />
              ))}
              <button type="submit">Approve all without warnings</button>
            </form>
          )}
        </div>
        <ul className="cards">{waiting.map((post) => editor(post))}</ul>
        {scheduled.length > 0 && (
          <div id="scheduled">
            <h3>Approved and scheduled</h3>
            <ul className="cards">{scheduled.map((post) => editor(post))}</ul>
          </div>
        )}
      </Section>

      {problems.length > 0 && (
        <Section name="attention" title="Needs attention" startOpen>
          <ul className="cards">{problems.map((post) => editor(post, true))}</ul>
        </Section>
      )}

      <Section name="holidays" title="Holiday posts" show={about('holiday', 'holidays')}>
        <form action={saveHolidays} key={profile!.holidays.join()}>
          <p className="note">
            A week before each holiday you tick, the AI makes a picture and writes a post for you to approve. It goes out at 10am.
            Each picture costs about 3 cents on your Google account.
          </p>
          <fieldset className="days">
            <legend>Holidays</legend>
            {HOLIDAYS.map((h) => (
              <label key={h.id}>
                <input type="checkbox" name="holiday" value={h.id} defaultChecked={profile!.holidays.includes(h.id)} /> {h.name}, {dayOf(upcoming(h, profile!).date)}
              </label>
            ))}
          </fieldset>
          <AiSubmit>Save holidays</AiSubmit>
        </form>
      </Section>

      <Section name="photos" title="Photos and videos" show={about('added', 'video_added', 'rights', 'limit', 'video_limit', 'too_large', 'unsupported', 'heic', 'video_length', 'rate_limited')}>
        {unused === 0 && <p>No unused photos or videos are left. Add more for your next posts.</p>}
        <form action="/api/photos" method="post" encType="multipart/form-data">
          <label>Add a photo or short video <input type="file" name="photo" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" required /></label>
          <p className="note">Videos: MP4 or MOV, 3 to 90 seconds, up to 50 MB. The AI cannot watch them, so check the words before you approve.</p>
          <label>
            <input type="checkbox" name="rights" required /> I have the right to use this photo or video, and permission from
            anyone who can be recognised in it.
          </label>
          {getWriter() !== null && (
            <label><input type="checkbox" name="draft" defaultChecked /> Let the AI write a post about this photo</label>
          )}
          <AiSubmit plain checkbox="draft">Upload</AiSubmit>
        </form>
        <ul className="grid">
          {photos.map((p) => (
            <li key={p.id}>
              {show(p.id, p.kind === 'video' ? 'Uploaded video' : p.generated ? 'AI picture' : 'Uploaded photo')}
              {p.generated && <span className="note">AI picture</span>}
              <form action={removePhoto}>
                <input type="hidden" name="id" value={p.id} />
                <button type="submit" className="quiet">Delete</button>
              </form>
            </li>
          ))}
        </ul>
      </Section>

      {expired.length > 0 && (
        <Section name="expired" title="Expired without being published">
          <ul className="cards">
            {expired.slice(0, 5).map((post) => (
              <li key={post.id} className="card">
                {head(post)}
                <p>{post.message}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {published.length > 0 && (
        <Section name="published" title={`Published (${published.length})`} className="published" show={published.some((post) => post.id === openId) || about('updated', 'deleted', 'unchanged', 'change', 'not_allowed')}>
          <ul className="cards">
              {published.map((post) => card(post, (
                <>
                  <form action={changeOnPage}>
                    {id(post)}
                    <label>Text on your Page<textarea name="message" defaultValue={post.message} rows={4} maxLength={2000} key={post.message} /></label>
                    <button type="submit">Update on Facebook</button>
                  </form>
                  {post.remotePostId && (
                    <div className="row">
                      <a className="share" href={`https://www.facebook.com/${post.remotePostId}`} target="_blank" rel="noopener noreferrer">Open on Facebook</a>
                      <ShareButton postId={post.remotePostId} message={post.message} />
                    </div>
                  )}
                  <form action={deleteOnPage}>{id(post)}<button type="submit" className="quiet">Delete from Facebook</button></form>
                </>
              ), post.publishedAt ?? post.scheduledAt))}
            </ul>
        </Section>
      )}
    </main>
  )
}
