import { getDb } from '@/db/client'
import { listPhotos } from '@/photos/photos'
import { requireBusiness } from '@/web/current-user'
import { Nav } from '../nav'
import { removePhoto } from './actions'

const MESSAGES: Record<string, string> = {
  added: 'Photo added.',
  rights: 'Confirm that you have the right to use this photo.',
  limit: 'You have 200 photos, the most allowed. Delete some first.',
  too_large: 'That photo is too large. Use one under 10 MB.',
  unsupported: 'Use a JPEG, PNG or WebP photo.',
  heic: 'iPhone HEIC photos are not supported yet. On your iPhone choose Settings, Camera, Formats, Most Compatible, or send a JPEG.',
  rate_limited: 'Too many uploads. Try again in an hour.',
}

export default async function PhotosPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const photos = await listPhotos(getDb(), await requireBusiness())
  const { status } = await searchParams
  return (
    <main>
      <Nav />
      <h1>Photos</h1>
      {status && MESSAGES[status] && <p role="status">{MESSAGES[status]}</p>}
      {photos.length < 3 && <p>Add at least 3 photos for one week of posts.</p>}
      <form action="/api/photos" method="post" encType="multipart/form-data">
        <p><label>Photo <input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required /></label></p>
        <p>
          <label>
            <input type="checkbox" name="rights" required /> I have the right to use this photo, and permission from
            anyone who can be recognised in it.
          </label>
        </p>
        <button type="submit">Upload</button>
      </form>
      <ul>
        {photos.map((p) => (
          <li key={p.id}>
            {/* Private route: the image optimiser would fetch it without the session. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/photos/${p.id}`} alt="Uploaded photo" width={200} />
            <form action={removePhoto}>
              <input type="hidden" name="id" value={p.id} />
              <button type="submit">Delete</button>
            </form>
          </li>
        ))}
      </ul>
    </main>
  )
}
