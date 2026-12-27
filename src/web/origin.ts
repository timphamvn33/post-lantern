/** For route handlers that change data. Server actions have this check built in. */
export function isSameOrigin(originHeader: string | null, appUrl: string): boolean {
  return originHeader === appUrl
}
