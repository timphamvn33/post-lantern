import sharp from 'sharp'
import type { Illustrator } from './picture'
import type { Writer } from './writer'

/** A stand-in that fills in a template, for local use and tests. No AI is involved. */
export function fakeWriter(): Writer {
  let n = 0
  const openings = ['A little something from', 'News from', 'Hello from', 'Thinking of you at']
  return {
    async write({ business, topic, note }) {
      const about = note ?? topic ?? 'what we do'
      return { message: `[Sample draft] ${openings[n++ % openings.length]} ${business.name}: ${about}. We would love to see you.` }
    },
    async review() {
      return { claims: [], faces: false, children: false }
    },
    async reply({ business, text }) {
      if (/hour|open/i.test(text) && business.hours) return { reply: `Our hours are ${business.hours}.`, category: 'hours', sure: true }
      return { reply: 'Thank you for reaching out. Our team will follow up.', category: 'other', sure: false }
    },
  }
}

/** A plain coloured square in place of a picture, for local use and tests. */
export function fakeIllustrator(): Illustrator {
  return {
    async picture() {
      // A different colour each time, so that a new picture can be told from the old one.
      const [r, g, b] = [0, 0, 0].map(() => Math.floor(Math.random() * 256))
      return sharp({ create: { width: 1024, height: 1024, channels: 3, background: { r, g, b } } }).jpeg().toBuffer()
    },
  }
}
