// Keep the most recent 20 in stable order, including equal timestamps.
// Never reorder the shared snapshot or sort the whole transaction history.
export function recentByDate<T extends { createdAt: string }>(rows: readonly T[], include: (row: T) => boolean): T[] {
  const recent: T[] = []
  for (const row of rows) {
    if (!include(row)) continue
    if (recent.length === 20 && row.createdAt.localeCompare(recent[19].createdAt) <= 0) continue
    let start = 0
    let end = recent.length
    while (start < end) {
      const middle = Math.floor((start + end) / 2)
      if (row.createdAt.localeCompare(recent[middle].createdAt) > 0) end = middle
      else start = middle + 1
    }
    recent.splice(start, 0, row)
    if (recent.length > 20) recent.pop()
  }
  return recent
}
