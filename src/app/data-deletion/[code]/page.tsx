import { eq } from 'drizzle-orm'
import { getDb } from '@/db/client'
import { dataDeletions } from '@/db/schema'

export default async function DeletionStatusPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const [row] = /^[a-f0-9]{16}$/.test(code)
    ? await getDb().select().from(dataDeletions).where(eq(dataDeletions.code, code))
    : []
  return (
    <main>
      <h1>Data deletion</h1>
      {row ? (
        <p>Request {code} was completed on {row.at.toISOString().slice(0, 10)}. The Facebook data we held for you is deleted.</p>
      ) : (
        <p>We do not know that confirmation code.</p>
      )}
    </main>
  )
}
