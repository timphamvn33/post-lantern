import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'

/** Private storage. A cloud version replaces the local one when the app is hosted. */
export interface PhotoStorage {
  put(key: string, data: Buffer): Promise<void>
  get(key: string): Promise<Buffer>
  delete(key: string): Promise<void>
  /** Removes every file in one business's folder. */
  deleteAll(folder: string): Promise<void>
}

export function localStorage(dataDir: string): PhotoStorage {
  const root = resolve(dataDir)
  const path = (key: string) => {
    const full = resolve(root, key)
    if (!full.startsWith(root + sep)) throw new Error('Invalid storage key')
    return full
  }
  return {
    async put(key, data) {
      const file = path(key)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, data)
    },
    async get(key) {
      return readFile(path(key))
    },
    async delete(key) {
      await rm(path(key), { force: true })
    },
    async deleteAll(folder) {
      await rm(path(folder), { recursive: true, force: true, maxRetries: 3 })
    },
  }
}
