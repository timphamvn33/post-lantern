/** PostgreSQL error 23505, possibly wrapped by the query builder. */
export function isUniqueViolation(error: unknown): boolean {
  for (let e = error as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === '23505') return true
  }
  return false
}

export class DatabaseError extends Error {
  constructor(readonly code: string | undefined) {
    super(`Database query failed${code ? ` (${code})` : ''}`)
    this.name = 'DatabaseError'
  }
}

/** A failed query's error quotes every value in it, which would put post text and tokens in the log. */
export function withoutData(error: unknown): unknown {
  for (let e = error as { code?: unknown; query?: unknown; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (typeof e.query === 'string' || (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code))) {
      let code: string | undefined
      for (let c = e; c && !code; c = c.cause as typeof e) code = typeof c.code === 'string' ? c.code : undefined
      return new DatabaseError(code)
    }
  }
  return error
}
