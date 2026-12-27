export type WriterFact = {
  kind: string
  label: string
  detail: string
  price?: string
  dollarsOff?: string
  percentOff?: number
  startsOn?: string
  endsOn?: string
}

export type WriterBusiness = { name: string; type: string; description: string; services: string; hours: string; tone: string }

export type WriteRequest = {
  business: WriterBusiness
  facts: WriterFact[]
  topic: string | null
  /** What the owner asked this post to be about. */
  note: string | null
  date: string
  photo: Buffer | null
  recent: string[]
}

export type Review = {
  /** Checkable statements in the text. `factNumber` points into the facts given, or is null if none supports it. */
  claims: { quote: string; support: 'fact' | 'business' | 'none'; factNumber: number | null }[]
  faces: boolean
  children: boolean
}

export type ReplyRequest = { business: WriterBusiness; facts: WriterFact[]; kind: 'comment' | 'message'; text: string }
export type ReplyCategory = 'hours' | 'location' | 'price' | 'thanks' | 'complaint' | 'other'
export type Reply = { reply: string; category: ReplyCategory; sure: boolean }

/** The AI only turns words into words. It has no tools, tokens or database access. */
export interface Writer {
  write(request: WriteRequest): Promise<{ message: string }>
  review(request: { message: string; facts: WriterFact[]; business: WriterBusiness; photo: Buffer | null }): Promise<Review>
  reply(request: ReplyRequest): Promise<Reply>
}

export class WriterError extends Error {
  constructor(readonly reason: 'refused' | 'unusable' | 'unavailable') {
    super(`The writer failed: ${reason}`)
  }
}
