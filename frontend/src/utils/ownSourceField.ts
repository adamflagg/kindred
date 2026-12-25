interface Sourced {
  source_field: string
  source_fields?: unknown
}

const sourceFieldsOf = (request: Sourced): string[] =>
  Array.isArray(request.source_fields) && request.source_fields.length > 0
    ? request.source_fields
    : [request.source_field]

/**
 * The source a request had before others were merged into it: a merge gives it the strongest of them all.
 * The same rule as `_own_source_fields` in `api/routers/requests.py`, which decides what a split leaves.
 *
 * @param linkedField the source field of the request's own (primary) source link, if it has one
 */
export function ownSourceField(
  request: Sourced,
  mergedIn: readonly Sourced[],
  linkedField: string | undefined
): string {
  const brought = new Set(mergedIn.flatMap(sourceFieldsOf))
  const unexplained = sourceFieldsOf(request).filter((field) => !brought.has(field))
  // More than one after a merged-in request was deleted. A split keeps the one that counts now.
  const own = unexplained.includes(request.source_field) ? request.source_field : unexplained[0]
  // A link may say nothing, as an empty string.
  const linked = linkedField === '' ? undefined : linkedField
  return own ?? linked ?? request.source_field
}
