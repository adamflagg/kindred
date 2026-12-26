/**
 * Leaves out a bunk request staff merged into another one. A merge keeps the row, still `resolved`,
 * so a split can bring it back; only `merged_into` says it is no longer a request of its own. Every
 * read that shows or counts requests carries this. The server's twin is `NOT_MERGED_AWAY_FILTER`
 * (`api/constants/filters.py`).
 */
export const NOT_MERGED_AWAY = '(merged_into = "" || merged_into = null)'
