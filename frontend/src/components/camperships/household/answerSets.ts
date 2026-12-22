/**
 * The household page's answer sets, labelled by form (adult aid form design GF-2 B): each form prices its own bucket,
 * so a household where an adult filed the adult aid form shows two sets. Pure words.
 */
import type { ApiAidAnswer, ApiAidHouseholdPage, ApiAidIncome } from '../../../types/api-types'
import type { FormSource } from '../marks/words'
import { campDayOf } from '../intake/intakeModel'
import { programLabel } from '../requests/programLabel'

/** One answer set on the household page: which form, who filed it and when, and the requests it prices. */
export interface AnswerSet {
  readonly source: FormSource
  /** Who filed it and when; CampMinder's household form names neither on the page, so its band leaves them out. */
  readonly filed_by?: string | undefined
  readonly filed_on?: string | undefined
  readonly prices: ReadonlyArray<{ readonly camper_name: string; readonly program_key: string }>
}

const FORM_NAME: Readonly<Record<FormSource, string>> = {
  campminder: 'CampMinder aid form',
  google_form: 'Adult aid form',
}

/** "A", "A and B", "A, B and C". */
function andList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`
}

/**
 * A set's band words (GF-2 B): the form's name, and "Mia Johnson, Nov 5 · prices Mia's Women's Weekend request". Each
 * form prices its own bucket, so the requests it prices say which figures move which award.
 */
export function answerSetHead(
  set: AnswerSet,
  programs: Readonly<Record<string, string>>
): { name: string; meta: string } {
  // By camper (full name), each request counted: two campers of one first name, or two requests in one program, stay
  // apart. A camper reads by first name unless another camper here shares it.
  const byCamper = new Map<string, { labels: string[]; requests: number }>()
  for (const p of set.prices) {
    const entry = byCamper.get(p.camper_name) ?? { labels: [], requests: 0 }
    const label = programLabel(programs, p.program_key)
    if (!entry.labels.includes(label)) entry.labels.push(label)
    entry.requests += 1
    byCamper.set(p.camper_name, entry)
  }
  const firstOf = (name: string) => name.split(' ')[0] ?? name
  const firsts = [...byCamper.keys()].map(firstOf)
  const priced = [...byCamper.entries()].map(([name, { labels, requests }]) => {
    const first = firstOf(name)
    const who = firsts.filter((f) => f === first).length > 1 ? name : first
    return `${who}'s ${andList(labels)} ${requests === 1 ? 'request' : 'requests'}`
  })
  const prices = priced.length === 0 ? 'prices no request yet' : `prices ${andList(priced)}`
  // A submission time (the adult aid form's) is read on camp time, as Form intake reads it; a bare day as written.
  const filed = [set.filed_by ?? '', set.filed_on ? campDayOf(set.filed_on) : '']
    .filter(Boolean)
    .join(', ')
  return {
    name: FORM_NAME[set.source],
    meta: filed === '' ? prices : `${filed} · ${prices}`,
  }
}

/** One request's own adult aid form answer set (GF-2 B): its band's words and its figures. */
export interface OwnAnswerSet {
  readonly requestId: string
  readonly set: AnswerSet
  readonly answers: readonly ApiAidAnswer[]
}

/**
 * The page's answer sets by form (GF-2 B), or null when only CampMinder's form prices the household's requests, so
 * its Income keeps the one-form table. `campminder` prices every request with no answer set of its own; with
 * `householdCmId`, only those that household filed for or pays a share of.
 */
export function answerSetsOf(
  page: ApiAidHouseholdPage,
  householdCmId?: number
): { readonly campminder: AnswerSet; readonly own: readonly OwnAnswerSet[] } | null {
  const own = page.requests.filter((r) => r.answers_source === 'google_form')
  if (own.length === 0) return null
  const priced = (r: ApiAidHouseholdPage['requests'][number]) => ({
    camper_name: r.row.camper_name,
    program_key: r.row.program_key ?? '',
  })
  return {
    campminder: {
      source: 'campminder',
      prices: page.requests
        .filter(
          (r) =>
            r.answers_source !== 'google_form' &&
            (householdCmId === undefined ||
              r.row.household_cm_id === householdCmId ||
              r.shares.some((s) => s.household_cm_id === householdCmId))
        )
        .map(priced),
    },
    own: own.map((r) => ({
      requestId: r.row.request_id,
      set: {
        source: 'google_form',
        filed_by: r.row.camper_name,
        filed_on: r.form_submitted_at ?? '',
        prices: [priced(r)],
      },
      answers: r.own_answers ?? [],
    })),
  }
}

/** What an answer nobody gave reads as: a yes/no answer is stored "false" whether or not the form asked. */
const NO_ANSWER: ReadonlySet<string> = new Set(['', 'false'])

/** An application with no CampMinder form behind it, and no correction, note or flag of its own. */
export const isBlankIncome = (income: ApiAidIncome): boolean =>
  income.form_people.length === 0 &&
  income.flags.length === 0 &&
  Object.values(income.notes).every((note) => note.trim() === '') &&
  income.answers.every((a) => !a.corrected && NO_ANSWER.has(a.synced))
