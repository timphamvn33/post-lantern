import { ApiError, type GoogleGenAI } from '@google/genai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { geminiWriter } from '@/ai/gemini'

// The page says only "could not write", so the terminal has to say why.
describe('when the AI request fails', () => {
  afterEach(() => vi.restoreAllMocks())

  const request = { business: {}, facts: [], recent: [], note: 'SECRET NOTE', topic: null, photo: null } as never

  async function logged(error: unknown) {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = { models: { generateContent: () => Promise.reject(error) } } as unknown as GoogleGenAI
    await expect(geminiWriter('key', client).write(request)).rejects.toMatchObject({ reason: 'unavailable' })
    return log.mock.calls.flat().join(' ')
  }

  it.each([
    [400, 'API key not valid. Please pass a valid API key.', 'GEMINI_API_KEY'],
    [403, 'PERMISSION_DENIED', 'not allowed'],
    [404, 'models/x is not found', 'gemini-3.5-flash-lite'],
    [429, 'RESOURCE_EXHAUSTED', 'limit'],
    [503, 'UNAVAILABLE', 'try again'],
  ])('explains a %i', async (status, message, hint) => {
    const line = await logged(new ApiError({ status, message }))
    expect(line).toContain(String(status))
    expect(line).toContain(hint)
  })

  it('says when Google could not be reached', async () => {
    expect(await logged(new TypeError('fetch failed'))).toContain('Could not reach')
  })

  it('never repeats what was sent or what the error text says', async () => {
    expect(await logged(new ApiError({ status: 400, message: 'bad input: SECRET NOTE' }))).not.toContain('SECRET NOTE')
    expect(await logged(new Error('SECRET NOTE'))).not.toContain('SECRET NOTE')
  })
})
