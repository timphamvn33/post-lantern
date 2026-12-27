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

/** For functions that query as the database owner, outside withTenant. */
export function safely<A extends unknown[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args) => {
    try {
      return await fn(...args)
    } catch (error) {
      throw withoutData(error)
    }
  }
}

const HINTS: Record<string, string> = {
  '28P01': 'the database password in DATABASE_URL is not the one the database was created with',
  ECONNREFUSED: 'the database is not running. Start Docker Desktop, then the database (see README)',
  '3D000': 'the database named in DATABASE_URL does not exist',
  '42P01': 'database tables are missing. Run: pnpm db:migrate',
  '42703': 'the database is out of date. Run: pnpm db:migrate',
}

/** What to print in a log. Never the message, which can hold personal data. */
export function explain(error: unknown): string {
  const name = error instanceof Error ? error.name : 'unknown'
  for (let e = error as { code?: unknown; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (typeof e.code === 'string') return HINTS[e.code] ? `${HINTS[e.code]} (${e.code})` : `${name} (${e.code})`
  }
  return name
}
