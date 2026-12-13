// Missing costs must break the line. An isolated valid point still gets a marker.
export function chartSegments(values: readonly (number | null)[]) {
  const groups: { index: number; value: number }[][] = []
  values.forEach((value, index) => {
    if (value === null) return
    if (!index || values[index - 1] === null) groups.push([])
    groups[groups.length - 1].push({ index, value })
  })
  return groups
}
