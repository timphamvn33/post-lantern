import { createHmac } from 'node:crypto'
import { INBOX_SCOPES, MetaError, PUBLISH_SCOPES, type MetaClient, type MetaErrorKind } from './client'

// Checked against developers.facebook.com on 2026-12-24.
const VERSION = 'v27.0'
const GRAPH = `https://graph.facebook.com/${VERSION}`

type Config = { appId: string; appSecret: string; configId?: string; fetch?: typeof fetch }
type Json = Record<string, unknown>

function kindOf(status: number, code: number | undefined): MetaErrorKind {
  if (code === 190 || code === 102) return 'auth'
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80001) return 'rate'
  if (code === 10 || code === 283 || (code !== undefined && code >= 200 && code <= 299)) return 'permission'
  if (status >= 500 || code === undefined) return 'unknown'
  return 'rejected'
}

export function graphClient(config: Config): MetaClient {
  const send = config.fetch ?? fetch
  const proof = (token: string) => createHmac('sha256', config.appSecret).update(token).digest('hex')

  async function call(method: string, path: string, params: Record<string, string>, file?: { data: Buffer; type: string; name: string }): Promise<Json> {
    const url = new URL(path.startsWith('https://') ? path : `${GRAPH}/${path}`)
    const all = { ...params }
    if (all.access_token) all.appsecret_proof = proof(all.access_token)

    let body: URLSearchParams | FormData | undefined
    if (method === 'GET' || method === 'DELETE') {
      for (const [k, v] of Object.entries(all)) url.searchParams.set(k, v)
    } else if (file) {
      body = new FormData()
      for (const [k, v] of Object.entries(all)) body.set(k, v)
      body.set('source', new Blob([new Uint8Array(file.data)], { type: file.type }), file.name)
    } else {
      body = new URLSearchParams(all)
    }

    let status: number
    let json: Json
    try {
      // A video takes far longer to send than anything else.
      const response = await send(url, { method, body, signal: AbortSignal.timeout(file?.type.startsWith('video/') ? 300_000 : 30_000) })
      status = response.status
      json = (await response.json()) as Json
    } catch {
      // The original error may quote the address, which can hold a token.
      throw new MetaError('unknown')
    }
    const error = json.error as { code?: number } | undefined
    if (error || status >= 400) throw new MetaError(kindOf(status, error?.code), error?.code)
    return json
  }

  const text = (value: unknown): string => {
    if (typeof value !== 'string' || !value) throw new MetaError('unknown')
    return value
  }

  // Facebook can answer 200 with "success": false.
  const done = (json: Json) => {
    if (json.success === false) throw new MetaError('rejected')
  }
  // A post's id is "page_post". A video has a plain id, and its words are its description.
  const wordsOf = (postId: string) => (postId.includes('_') ? 'message' : 'description')

  type Said = { id: string; message?: string; created_time: string; from?: { id?: string; name?: string }; parent?: { id: string } }
  const said = (row: Said) => ({
    id: row.id,
    text: row.message ?? '',
    // Facebook can leave out who wrote a comment. Its id then stands in, so no two people are merged.
    senderId: row.from?.id ?? `unknown:${row.id}`,
    senderName: row.from?.name ?? '',
    at: new Date(row.created_time),
  })

  return {
    loginUrl(state, redirectUri, inbox) {
      const url = new URL(`https://www.facebook.com/${VERSION}/dialog/oauth`)
      url.searchParams.set('client_id', config.appId)
      url.searchParams.set('redirect_uri', redirectUri)
      url.searchParams.set('state', state)
      url.searchParams.set('response_type', 'code')
      // With Facebook Login for Business the permissions live in the configuration.
      if (config.configId) url.searchParams.set('config_id', config.configId)
      else url.searchParams.set('scope', [...PUBLISH_SCOPES, ...(inbox ? INBOX_SCOPES : [])].join(','))
      return url.toString()
    },

    async exchangeCode(code, redirectUri) {
      const app = { client_id: config.appId, client_secret: config.appSecret }
      const short = await call('GET', 'oauth/access_token', { ...app, redirect_uri: redirectUri, code })
      const long = await call('GET', 'oauth/access_token', {
        ...app,
        grant_type: 'fb_exchange_token',
        fb_exchange_token: text(short.access_token),
      })
      return text(long.access_token)
    },

    async userId(userToken) {
      return text((await call('GET', 'me', { fields: 'id', access_token: userToken })).id)
    },

    async listPages(userToken) {
      type Row = { id: string; name: string; access_token?: string; tasks?: string[] }
      const rows: Row[] = []
      let after: string | undefined
      // The cap stops a repeating cursor from looping for ever.
      for (let page = 0; page < 20; page++) {
        const json = await call('GET', 'me/accounts', {
          fields: 'id,name,access_token,tasks', limit: '100', access_token: userToken, ...(after && { after }),
        })
        rows.push(...((json.data ?? []) as Row[]))
        const paging = json.paging as { next?: string; cursors?: { after?: string } } | undefined
        after = paging?.next ? paging.cursors?.after : undefined
        if (!after) break
      }
      return rows.flatMap((p) => (p.access_token ? [{ id: p.id, name: p.name, accessToken: p.access_token, tasks: p.tasks ?? [] }] : []))
    },

    async publishText(pageId, token, message) {
      return { postId: text((await call('POST', `${pageId}/feed`, { message, access_token: token })).id) }
    },

    async publishPhoto(pageId, token, message, jpeg) {
      const json = await call('POST', `${pageId}/photos`, { caption: message, access_token: token }, { data: jpeg, type: 'image/jpeg', name: 'photo.jpg' })
      return { postId: text(json.post_id) }
    },

    async publishVideo(pageId, token, message, video, type) {
      const file = { data: video, type, name: type === 'video/quicktime' ? 'video.mov' : 'video.mp4' }
      const json = await call('POST', `https://graph-video.facebook.com/${VERSION}/${pageId}/videos`, { description: message, access_token: token }, file)
      return { postId: text(json.id) }
    },

    async editPost(postId, token, message) {
      done(await call('POST', postId, { [wordsOf(postId)]: message, access_token: token }))
    },

    async deletePost(postId, token) {
      try {
        done(await call('DELETE', postId, { access_token: token }))
      } catch (error) {
        const refused = error instanceof MetaError && (error.kind === 'rejected' || error.kind === 'permission')
        if (!refused || !postId.includes('_')) throw error
        // A photo post can also be removed by removing its photo.
        let photo: string | undefined
        try {
          const json = await call('GET', postId, { fields: 'attachments{type,target{id}}', access_token: token })
          const attached = (json.attachments as { data?: { type?: string; target?: { id?: string } }[] } | undefined)?.data?.[0]
          if (attached?.type === 'photo') photo = attached.target?.id
        } catch {
          // The first refusal is the one worth reporting.
        }
        if (!photo) throw error
        done(await call('DELETE', photo, { access_token: token }))
      }
    },

    async currentText(postId, token) {
      const field = wordsOf(postId)
      const value = (await call('GET', postId, { fields: field, access_token: token }))[field]
      return typeof value === 'string' ? value : null
    },

    async listComments(pageId, token) {
      const fields = 'id,comments.filter(stream).order(reverse_chronological).limit(50){id,message,from,created_time,parent}'
      const json = await call('GET', `${pageId}/published_posts`, { fields, limit: '25', access_token: token })
      const posts = (json.data ?? []) as { id: string; comments?: { data?: Said[] } }[]
      return posts.flatMap((post) =>
        (post.comments?.data ?? []).map((row) => ({ ...said(row), postId: post.id, ...(row.parent && { parentId: row.parent.id }) })),
      )
    },

    async listMessages(pageId, token) {
      const fields = 'id,messages.limit(10){id,message,from,created_time}'
      const json = await call('GET', `${pageId}/conversations`, { platform: 'messenger', fields, limit: '25', access_token: token })
      const threads = (json.data ?? []) as { id: string; messages?: { data?: Said[] } }[]
      return threads.flatMap((thread) => (thread.messages?.data ?? []).map((row) => ({ ...said(row), thread: thread.id })))
    },

    async recentPosts(pageId, token) {
      const json = await call('GET', `${pageId}/published_posts`, { fields: 'id,message,created_time', limit: '25', access_token: token })
      const rows = (json.data ?? []) as { id: string; message?: string; created_time: string }[]
      return rows.map((p) => ({ id: p.id, message: p.message ?? '', createdAt: new Date(p.created_time) }))
    },

    async revoke(userId, userToken, permissions) {
      for (const permission of permissions) {
        await call('DELETE', `${userId}/permissions/${permission}`, { access_token: userToken })
      }
    },

    async subscribePage(pageId, token) {
      await call('POST', `${pageId}/subscribed_apps`, { subscribed_fields: 'feed,messages', access_token: token })
    },

    async replyToComment(commentId, token, message) {
      await call('POST', `${commentId}/comments`, { message, access_token: token })
    },

    async sendMessage(pageId, token, recipientId, body) {
      await call('POST', `${pageId}/messages`, {
        recipient: JSON.stringify({ id: recipientId }),
        messaging_type: 'RESPONSE',
        message: JSON.stringify({ text: body }),
        access_token: token,
      })
    },
  }
}
