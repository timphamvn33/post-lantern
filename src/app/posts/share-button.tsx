'use client'

import { useState } from 'react'

/**
 * Facebook no longer lets apps post into groups, so this helps the owner do it:
 * it copies the words and opens the post, where they press Share.
 */
export function ShareButton({ postId, message }: { postId: string; message: string }) {
  const [copied, setCopied] = useState<boolean | null>(null)

  return (
    <div>
      <a
        className="share"
        href={`https://www.facebook.com/${encodeURIComponent(postId)}`}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => {
          navigator.clipboard.writeText(message).then(() => setCopied(true), () => setCopied(false))
        }}
      >
        Share to groups
      </a>
      <p className="note" aria-live="polite">
        {copied === null && 'Copies the text and opens the post. On Facebook, press Share and choose a group.'}
        {copied === true && 'Text copied. On Facebook, press Share, choose a group, and paste.'}
        {copied === false && 'The text could not be copied. Copy it from the box above, then press Share on Facebook.'}
      </p>
    </div>
  )
}
