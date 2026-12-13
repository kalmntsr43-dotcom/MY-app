// Presentation only: the count is derived from the existing menu portions.
export function formatPortionCount(count: number): string {
  if (count === 0) return 'لا توجد حصص'
  if (count === 1) return 'حصة واحدة'
  if (count === 2) return 'حصتان'
  return count <= 10 ? `${count} حصص` : `${count} حصة`
}
