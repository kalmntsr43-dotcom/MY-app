const pageSize = 50

export function pageWindow(length: number, requested: number) {
  const last = Math.max(0, Math.ceil(length / pageSize) - 1)
  const index = Math.min(last, Math.max(0, requested))
  const start = index * pageSize
  return { start, end: Math.min(length,start + pageSize), index, last }
}
