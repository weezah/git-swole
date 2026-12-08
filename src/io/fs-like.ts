// Structural subset of `$.fs` that the storage layer needs. `$.fs` satisfies it
// (checked at type level in tests/storage.test.ts).
// Real $.fs.stat rejects with a message ending ` failed: ENOENT` for a missing
// path; `version` is optional there (absent = nothing to condition on).
export type FsLike = {
  read(path: string): Promise<string>
  write(path: string, data: string): Promise<void>
  write(path: string, data: string, options: { ifVersion: number }): Promise<{ isSet: boolean; version: number }>
  stat(path: string): Promise<{ version?: number }>
  exists(path: string): Promise<boolean>
  list(path: string): Promise<{ name: string }[]>
}

export type MemoryFs = FsLike & {
  files: Map<string, string>
  versions: Map<string, number>
  /** test hook: called before each conditional write is evaluated */
  beforeWrite?: (path: string) => void
}

function enoent(op: string, path: string): Error {
  const e = new Error(`${op} ${path} failed: ENOENT`) as Error & { code: string }
  e.code = 'ENOENT'
  return e
}

export function memoryFs(): MemoryFs {
  const files = new Map<string, string>()
  const versions = new Map<string, number>()
  const bump = (p: string): number => {
    const v = (versions.get(p) ?? (files.has(p) ? 1 : 0)) + 1
    versions.set(p, v)
    return v
  }
  const fs: MemoryFs = {
    files,
    versions,
    async read(path) {
      const v = files.get(path)
      if (v === undefined) throw enoent('read', path)
      return v
    },
    write: (async (path: string, data: string, options?: { ifVersion: number }) => {
      if (options === undefined) {
        files.set(path, data)
        bump(path)
        return
      }
      fs.beforeWrite?.(path)
      const cur = files.has(path) ? (versions.get(path) ?? 1) : 0
      if (cur !== options.ifVersion) return { isSet: false, version: cur }
      files.set(path, data)
      return { isSet: true, version: bump(path) }
    }) as FsLike['write'],
    async stat(path) {
      if (!files.has(path)) throw enoent('stat', path)
      return { version: versions.get(path) ?? 1 }
    },
    async list(path) {
      const prefix = path.endsWith('/') ? path : path + '/'
      const names = [...files.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
        .map((k) => ({ name: k.slice(prefix.length) }))
      if (names.length === 0) throw enoent('list', path)
      return names
    },
    async exists(path) {
      return files.has(path)
    },
  }
  return fs
}
