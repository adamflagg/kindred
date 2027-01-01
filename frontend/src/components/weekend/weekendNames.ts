/**
 * What a weekend's CampMinder name holds: its identity, its description, and its address in a URL.
 *
 * CampMinder's names carry two things at once — the weekend's identity and
 * what it is, joined by a colon:
 *
 *   "Family Camp 1: Memorial Day Weekend"
 *   "Family Camp 5: JFAM Weekend (w/ kids 10 and under)"
 *
 * Names without a colon ("Women's Weekend", "Ready, Set, Camp", "JFAM Winter
 * Family Camp") pass through untouched.
 *
 * ★ A weekend's NAME on a page comes from `sessionName` (utils/sessionName.ts,
 * kindred#2763): the one staff gave it, else CampMinder's whole. Nothing here
 * shortens one. `weekendSlug`/`weekendRef` are an ADDRESS for a URL and never
 * rendered; `splitWeekendName(...).qualifier` and `weekendSubtitle` are the
 * second line under a name.
 */

export interface WeekendName {
  /** Compact identity for titles, pickers, tabs. */
  short: string
  /** What it is, when the name carried that separately. May be empty. */
  qualifier: string
}

export function splitWeekendName(name: string): WeekendName {
  const colon = name.indexOf(':')
  if (colon === -1) return { short: name.trim(), qualifier: '' }

  const short = name.slice(0, colon).trim()
  const qualifier = name.slice(colon + 1).trim()
  // A leading colon, or nothing before it, means the split would lose the
  // name rather than shorten it.
  if (short.length === 0) return { short: name.trim(), qualifier: '' }
  return { short, qualifier }
}

/**
 * Program tokens that appear across many weekends.
 *
 * They say what KIND of weekend it is, never which one, so they are noise in
 * an address — a slug's whole job is to tell two weekends apart. A hardcoded
 * constant rather than a config row: it changes about as often as the camp's
 * program lineup does, and a PR is the right amount of ceremony for that.
 *
 * Matched case-insensitively against whole words, so a weekend named only by
 * a shared token still slugs to something (see `weekendSlug`).
 */
const SHARED_PROGRAM_TOKENS = new Set(['jfam'])

/**
 * A run of digits and nothing else — the shape `resolveWeekendRef` reads as a
 * CampMinder id. A slug that matches this is not distinguishable from one.
 */
const DIGITS_ONLY = /^\p{N}+$/u

function initials(words: string[]): string {
  return words
    .map((word, index) => {
      // The trailing number is the identity — "Family Camp 1" is fc1, not fc1
      // truncated from something. Only at the end: a number in the middle is
      // part of a description that got this far.
      const isLast = index === words.length - 1
      if (isLast && DIGITS_ONLY.test(word)) return word
      return word.slice(0, 1)
    })
    .join('')
    .toLowerCase()
}

/**
 * A weekend's ADDRESS: `fc1`, `ww`, `mw`, `rsc`.
 *
 * A URL, first and foremost: `/weekend/fc1/map` is one staff can say out loud
 * where `/weekend/1000001/map` is not.
 *
 * Never rendered: initials name the wrong weekend ("Spring Family Camp" and
 * "Summer Family Camp" are both `sfc`). What a page prints is `sessionName`.
 *
 * Initials of the identity, with a trailing number kept whole — "Family Camp
 * 10" must not collide with "Family Camp 1". Read from the identity only, so
 * the description after the colon cannot drag every JFAM weekend onto one slug.
 *
 * Returns '' when a name has nothing to abbreviate INTO AN ADDRESS. Callers
 * must treat that as "not addressable" rather than as a slug; `weekendRef`
 * does.
 */
export function weekendSlug(name: string): string {
  const words = splitWeekendName(name)
    // An apostrophe sits INSIDE a word, so it is deleted rather than treated as
    // a separator. Splitting on it turns "Women's Weekend" into three words and
    // slugs it `wsw`.
    .short.replace(/['’]/g, '')
    // Every other mark IS a separator: "Ready, Set, Camp" is three words.
    // Digits survive because they are the identity.
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)

  const meaningful = words.filter((word) => !SHARED_PROGRAM_TOKENS.has(word.toLowerCase()))
  const dropped = initials(meaningful)
  // A weekend named ONLY by shared tokens keeps them: a slug of '' would make
  // it unaddressable, which is worse than one that reads oddly. The SAME
  // escape hatch covers a slug left as bare digits — "JFAM 10" without its
  // token is `10`, which `resolveWeekendRef` reads as a CampMinder id, so the
  // URL would not resolve back to the weekend that emitted it. Keeping the
  // token gives `j10`, which does.
  const slug = meaningful.length > 0 && !DIGITS_ONLY.test(dropped) ? dropped : initials(words)

  // Nothing but digits to work with even then: the numeric space belongs to
  // CampMinder ids, so this weekend has no address of its own to offer.
  return DIGITS_ONLY.test(slug) ? '' : slug
}

/** The minimum a weekend must carry to be addressed. */
export interface AddressableWeekend {
  session_cm_id: number
  name: string
}

/**
 * What to put in a URL for this weekend.
 *
 * The slug when it is unique among the weekends given, and the CampMinder id
 * when it is not — or when `weekendSlug` declines to give one at all. An
 * ambiguous slug that resolved to whichever row sorted first would open the
 * WRONG weekend, and a URL that lies about which weekend you are looking at is
 * worse than an ugly one.
 *
 * Whatever this emits, `resolveWeekendRef` must read back as the same weekend.
 */
export function weekendRef(session: AddressableWeekend, sessions: AddressableWeekend[]): string {
  const slug = weekendSlug(session.name)
  if (slug.length === 0) return String(session.session_cm_id)
  const sharing = sessions.filter((other) => weekendSlug(other.name) === slug)
  return sharing.length === 1 ? slug : String(session.session_cm_id)
}

/**
 * The weekend a URL reference names, by slug or by CampMinder id.
 *
 * Undefined rather than a guess when a slug is ambiguous — the same judgement
 * `weekendRef` makes when it declines to emit one.
 */
export function resolveWeekendRef(
  sessions: AddressableWeekend[],
  ref: string | undefined
): AddressableWeekend | undefined {
  if (ref === undefined || ref.length === 0) return undefined

  // The same shape `weekendSlug` refuses to emit, so a slug can never land
  // here and be mistaken for an id.
  if (DIGITS_ONLY.test(ref)) {
    const id = Number(ref)
    return sessions.find((session) => session.session_cm_id === id)
  }

  const matches = sessions.filter((session) => weekendSlug(session.name) === ref.toLowerCase())
  return matches.length === 1 ? matches[0] : undefined
}

/**
 * The line under a weekend's name on the camper journey, or '' where it has
 * none (owner, 2026-08-18): "a subtitle (if any) of Keshet, JFAM, JFoC, etc."
 */
export function weekendSubtitle(name: string): string {
  const trimmed = name.trim()
  const legacy = LEGACY_SUBTITLES[trimmed]
  if (legacy !== undefined) return legacy
  const tail = trimmed.split(':').slice(1).join(':').trim()
  if (tail.length === 0) return ''
  for (const [prefix, short] of SUBTITLE_RULES) {
    if (tail.startsWith(prefix)) return short
  }
  return tail
}

/**
 * 2017-2019, which carried the identity in the NAME rather than a number. Staff
 * call them by number ("Family Camp 1"), so the subtitle keeps the original
 * name, which is the part a reader of a historical row actually recognises.
 */
const LEGACY_SUBTITLES: Readonly<Record<string, string>> = {
  'Spring Family Camp': 'Spring',
  'Keshet LGBTQ Family Camp': 'Keshet',
  'Summer Family Camp': 'Summer',
  'Fall Family Camp I': 'Fall I',
  'Fall Family Camp II': 'Fall II',
  'Fall Family Camp III': 'Fall III',
}

/**
 * Suffix -> subtitle, longest-prefix-first.
 *
 * ORDER MATTERS: `JFAM Sukkot` and `JFAM Chanukah` must be tested before the
 * bare `JFAM`, or they collapse onto it and lose the holiday that is the whole
 * reason a reader would tell those weekends apart.
 *
 * A suffix no rule matches falls through as itself rather than being dropped —
 * this list covers every suffix in the 2017-2026 catalogue, and the fallthrough
 * is for the one CampMinder invents next season.
 */
const SUBTITLE_RULES: ReadonlyArray<readonly [string, string]> = [
  ['Memorial Day', 'Memorial Day'],
  ['Labor Day', 'Labor Day'],
  ['Keshet', 'Keshet'],
  ['Jewish Families of Color', 'JFoC'],
  ['JFAM Sukkot', 'JFAM Sukkot'],
  ['JFAM Chanukah', 'JFAM Chanukah'],
  ['JFAM', 'JFAM'],
  ['Sukkot', 'Sukkot'],
]
