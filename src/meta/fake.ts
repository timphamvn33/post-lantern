import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { MetaError, type MetaClient, type MetaErrorKind } from './client'

type FakePost = { id: string; pageId: string; message: string; createdAt: string; photo: boolean; video?: boolean }
type State = {
  posts: FakePost[]
  revoked: string[]
  subscribed: string[]
  replies: { to: string; text: string }[]
  counter: number
}

export type FakeMeta = MetaClient & {
  readonly state: State
  /** Makes the next call of `method` fail. `applied` means the change happened before the failure. */
  failNext(method: keyof MetaClient, kind: MetaErrorKind, applied?: boolean): void
}

const empty = (): State => ({ posts: [], revoked: [], subscribed: [], replies: [], counter: 0 })

/**
 * A stand-in for Facebook, for local use and tests. Nothing leaves this computer.
 * With a file, the web app and the worker see the same pretend Page.
 */
export function fakeMeta(file?: string, clock: () => Date = () => new Date()): FakeMeta {
  let memory = empty()
  const failures: { method: string; kind: MetaErrorKind; applied: boolean }[] = []

  const read = (): State => {
    if (!file) return memory
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as State
    } catch {
      return empty()
    }
  }
  const write = (state: State) => {
    memory = state
    if (!file) return
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(state, null, 2))
  }

  function run<T>(method: keyof MetaClient, change: (state: State) => T): T {
    const index = failures.findIndex((f) => f.method === method)
    const failure = index < 0 ? undefined : failures.splice(index, 1)[0]
    if (failure && !failure.applied) throw new MetaError(failure.kind)
    const state = read()
    const result = change(state)
    write(state)
    if (failure) throw new MetaError(failure.kind)
    return result
  }

  const publish = (state: State, pageId: string, message: string, photo: boolean) => {
    const id = `${pageId}_${++state.counter}`
    state.posts.push({ id, pageId, message, photo, createdAt: clock().toISOString() })
    return { postId: id }
  }

  return {
    get state() {
      return read()
    },
    failNext(method, kind, applied = false) {
      failures.push({ method, kind, applied })
    },
    // Skips Facebook and returns straight to the app.
    loginUrl: (state, redirectUri) => `${redirectUri}?code=fake-code&state=${encodeURIComponent(state)}`,
    exchangeCode: async () => run('exchangeCode', () => 'user-token'),
    userId: async () => run('userId', () => 'fake-user'),
    listPages: async () =>
      run('listPages', () => [
        { id: 'page-1', name: 'Demo Page', accessToken: 'page-token-page-1', tasks: ['CREATE_CONTENT', 'MODERATE'] },
        { id: 'page-2', name: 'Second Demo Page', accessToken: 'page-token-page-2', tasks: ['MANAGE', 'CREATE_CONTENT'] },
      ]),
    publishText: async (pageId, _token, message) => run('publishText', (s) => publish(s, pageId, message, false)),
    publishPhoto: async (pageId, _token, message) => run('publishPhoto', (s) => publish(s, pageId, message, true)),
    publishVideo: async (pageId, _token, message) =>
      run('publishVideo', (s) => {
        const id = `video-${++s.counter}`
        s.posts.push({ id, pageId, message, photo: false, video: true, createdAt: clock().toISOString() })
        return { postId: id }
      }),
    editPost: async (postId, _token, message) =>
      run('editPost', (s) => {
        const post = s.posts.find((p) => p.id === postId)
        if (!post) throw new MetaError('rejected', 100)
        post.message = message
      }),
    deletePost: async (postId) =>
      run('deletePost', (s) => {
        s.posts = s.posts.filter((p) => p.id !== postId)
      }),
    recentPosts: async (pageId) =>
      run('recentPosts', (s) =>
        s.posts.filter((p) => p.pageId === pageId).map((p) => ({ id: p.id, message: p.message, createdAt: new Date(p.createdAt) })),
      ),
    revoke: async (userId) => run('revoke', (s) => void s.revoked.push(userId)),
    subscribePage: async (pageId) => run('subscribePage', (s) => void s.subscribed.push(pageId)),
    replyToComment: async (commentId, _token, text) => run('replyToComment', (s) => void s.replies.push({ to: commentId, text })),
    sendMessage: async (_pageId, _token, to, text) => run('sendMessage', (s) => void s.replies.push({ to, text })),
  }
}
