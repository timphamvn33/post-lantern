import type { Tx } from './client'
import { auditLogs } from './schema'

/** Records who did what. Never put personal data or file contents in `action` or `targetId`. */
export async function audit(
  tx: Tx,
  entry: { businessId: string; userId: string; action: string; targetId?: string },
): Promise<void> {
  await tx.insert(auditLogs).values(entry)
}
