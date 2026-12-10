import { db, type OperationIntentRecord } from './db'

export interface OperationIntentInput<TPayload> {
  storeId: string
  operationType: string
  payload: TPayload
}

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`).join(',')}}`
}

async function getOrCreateIntent<TPayload>(
  input: OperationIntentInput<TPayload>,
): Promise<OperationIntentRecord> {
  const fingerprint = stableSerialize(input.payload)
  return db.transaction('rw', db.operationIntents, async () => {
    const existing = await db.operationIntents
      .where('[storeId+operationType+fingerprint]')
      .equals([input.storeId, input.operationType, fingerprint])
      .first()
    if (existing) return existing

    const now = new Date().toISOString()
    const intent: OperationIntentRecord = {
      id: crypto.randomUUID(),
      storeId: input.storeId,
      operationType: input.operationType,
      fingerprint,
      idempotencyKey: crypto.randomUUID(),
      payload: input.payload,
      createdAt: now,
      updatedAt: now,
    }
    await db.operationIntents.add(intent)
    return intent
  })
}

/**
 * Persists the exact command snapshot before domain execution. A rejected or
 * interrupted attempt leaves the same key available for an identical retry.
 * A confirmed domain result retires the intent. Changed payloads are distinct.
 */
export async function executeWithOperationIntent<TPayload, TResult>(
  input: OperationIntentInput<TPayload>,
  execute: (idempotencyKey: string) => Promise<TResult>,
): Promise<TResult> {
  const intent = await getOrCreateIntent(input)
  const result = await execute(intent.idempotencyKey)
  await db.operationIntents.delete(intent.id)
  return result
}

export async function listPendingOperationIntents(
  storeId: string,
  operationType?: string,
): Promise<OperationIntentRecord[]> {
  const intents = await db.operationIntents.where('storeId').equals(storeId).toArray()
  return intents
    .filter((intent) => !operationType || intent.operationType === operationType)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function findPendingOperationIntent(
  input: OperationIntentInput<unknown>,
): Promise<OperationIntentRecord | undefined> {
  const fingerprint = stableSerialize(input.payload)
  return db.operationIntents
    .where('[storeId+operationType+fingerprint]')
    .equals([input.storeId, input.operationType, fingerprint])
    .first()
}

export async function discardPendingOperationIntent(id: string): Promise<void> {
  await db.operationIntents.delete(id)
}
