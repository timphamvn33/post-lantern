/** Ties Facebook's answer to the browser that asked, so nobody can plant their Page on your account. */
export const stateCookie = {
  name: 'oauth_state',
  options: {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/api/meta',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 600,
  },
}
