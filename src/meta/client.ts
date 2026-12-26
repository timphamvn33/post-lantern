export type MetaErrorKind = 'auth' | 'permission' | 'rate' | 'rejected' | 'unknown'

/** `unknown` means a write may or may not have happened. Never retry it without checking the Page. */
export class MetaError extends Error {
  constructor(
    readonly kind: MetaErrorKind,
    readonly code?: number,
  ) {
    super(`Facebook request failed: ${kind}${code === undefined ? '' : ` (code ${code})`}`)
  }
}

export type ManagedPage = { id: string; name: string; accessToken: string; tasks: string[] }
export type RemotePost = { id: string; message: string; createdAt: Date }
export type RemoteComment = { id: string; postId: string; text: string; senderId: string; senderName: string; at: Date; parentId?: string }
/** `thread` is the conversation the message belongs to. */
export type RemoteMessage = { id: string; thread: string; text: string; senderId: string; senderName: string; at: Date }

// business_management: without it Facebook can leave out Pages that belong to a business portfolio.
export const PUBLISH_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'business_management']
export const INBOX_SCOPES = ['pages_manage_metadata', 'pages_manage_engagement', 'pages_read_user_content', 'pages_messaging']

export interface MetaClient {
  loginUrl(state: string, redirectUri: string, inbox: boolean): string
  /** Returns a long-lived user token. */
  exchangeCode(code: string, redirectUri: string): Promise<string>
  userId(userToken: string): Promise<string>
  listPages(userToken: string): Promise<ManagedPage[]>
  publishText(pageId: string, pageToken: string, message: string): Promise<{ postId: string }>
  publishPhoto(pageId: string, pageToken: string, message: string, jpeg: Buffer): Promise<{ postId: string }>
  publishVideo(pageId: string, pageToken: string, message: string, video: Buffer, type: string): Promise<{ postId: string }>
  editPost(postId: string, pageToken: string, message: string): Promise<void>
  deletePost(postId: string, pageToken: string): Promise<void>
  recentPosts(pageId: string, pageToken: string): Promise<RemotePost[]>
  /** The words a published post has now, or null when they cannot be read. */
  currentText(postId: string, pageToken: string): Promise<string | null>
  /** Recent comments on the Page's posts, the Page's own included. */
  listComments(pageId: string, pageToken: string): Promise<RemoteComment[]>
  /** Recent Messenger messages, the Page's own included. */
  listMessages(pageId: string, pageToken: string): Promise<RemoteMessage[]>
  revoke(userId: string, userToken: string, permissions: string[]): Promise<void>
  subscribePage(pageId: string, pageToken: string): Promise<void>
  replyToComment(commentId: string, pageToken: string, message: string): Promise<void>
  sendMessage(pageId: string, pageToken: string, recipientId: string, text: string): Promise<void>
}
