import Anthropic from '@anthropic-ai/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { claudeWriter } from '@/ai/claude'

// The page says only "could not write", so the terminal has to say why.
describe('when the AI request fails', () => {
  afterEach(() => vi.restoreAllMocks())

  const request = { business: {}, facts: [], recent: [], note: 'SECRET NOTE', topic: null, photo: null } as never

  async function logged(error: unknown) {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = { beta: { messages: { parse: () => Promise.reject(error) } } } as unknown as Anthropic
    await expect(claudeWriter('key', client).write(request)).rejects.toThrow('The writer failed')
    return log.mock.calls.flat().join(' ')
  }
  const apiError = (status: number, type: string, message: string) =>
    Anthropic.APIError.generate(status, { type: 'error', error: { type, message } }, undefined, new Headers())

  it.each([
    [401, 'authentication_error', 'invalid x-api-key', 'ANTHROPIC_API_KEY'],
    [400, 'invalid_request_error', 'Your credit balance is too low to access the API.', 'no credit'],
    [404, 'not_found_error', 'model: x', 'claude-opus-5-6'],
    [429, 'rate_limit_error', 'slow down', 'Too many requests'],
    [529, 'overloaded_error', 'Overloaded', 'try again'],
  ])('explains a %i %s', async (status, type, message, hint) => {
    const line = await logged(apiError(status, type, message))
    expect(line).toContain(String(status))
    expect(line).toContain(type)
    expect(line).toContain(hint)
  })

  it('says when Anthropic could not be reached', async () => {
    expect(await logged(new Anthropic.APIConnectionError({}))).toContain('Could not reach')
  })

  it('never repeats what was sent or what the error text says', async () => {
    const line = await logged(apiError(400, 'invalid_request_error', 'bad input: SECRET NOTE'))
    expect(line).not.toContain('SECRET NOTE')
    expect(await logged(new Error('SECRET NOTE'))).not.toContain('SECRET NOTE')
  })
})
