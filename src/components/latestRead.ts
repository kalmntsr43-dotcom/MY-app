export type ReadResult<T> = { ok: true; data: T } | { ok: false; error: string }

/** Only the newest request may publish. Invalidation also covers unmount. */
export class LatestRead {
  private revision = 0
  invalidate() { this.revision += 1 }
  async run<T>(load: () => Promise<T>, publish: (result: ReadResult<T>) => void, fallback: string): Promise<void> {
    const revision = ++this.revision
    let result: ReadResult<T>
    try {
      result = { ok: true, data: await load() }
    } catch (caught) {
      result = { ok: false, error: caught instanceof Error ? caught.message : fallback }
    }
    if (revision === this.revision) publish(result)
  }
}
