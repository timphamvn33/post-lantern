import { expect, test } from 'vitest'
import { isSameOrigin } from '@/web/origin'

test('origin must match exactly', () => {
  expect(isSameOrigin('https://app.example', 'https://app.example')).toBe(true)
  expect(isSameOrigin('https://app.example.evil.com', 'https://app.example')).toBe(false)
  expect(isSameOrigin('http://app.example', 'https://app.example')).toBe(false)
  expect(isSameOrigin('null', 'https://app.example')).toBe(false)
  expect(isSameOrigin(null, 'https://app.example')).toBe(false)
})
