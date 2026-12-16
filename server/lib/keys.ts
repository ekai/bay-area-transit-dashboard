/** The API keys some cards can't do without. All are free; src/components/NeedsKey.tsx says where from. */
export type KeyName = 'API_511_TOKEN' | 'ACTRANSIT_API_TOKEN'

/** The key, or undefined when .env leaves it out or blank. */
export const apiKey = (name: KeyName): string | undefined => process.env[name]?.trim() || undefined

/** Thrown for want of a key, so a card can say which one rather than that something failed. */
export class MissingKey extends Error {
  constructor(readonly key: KeyName) {
    super(`${key} is not set`)
  }
}

export function requireKey(name: KeyName): string {
  const key = apiKey(name)
  if (!key) throw new MissingKey(name)
  return key
}

/** For `.catch()`: an empty list when the only trouble is a missing key. */
export function noneWithoutKey(err: unknown): never[] {
  if (err instanceof MissingKey) return []
  throw err
}
