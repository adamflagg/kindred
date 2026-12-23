/**
 * A party's marks, as the board card draws them (kindred#2532).
 *
 * Moved out of `FamilyCard.tsx` when the Roster tab took on the board's icons.
 * One implementation for both, so a mark, its colour, its hover words and the
 * rule that decides it cannot come to differ between a card and a table row.
 * The card's output is pinned byte for byte by `FamilyCard.golden.test.tsx`.
 *
 * Which marks exist, what was struck and why: `docs/reference/weekend-card-vocabulary.md`.
 *
 * `size` says which surface a mark sits on, where that changes its geometry:
 * `card` is the board card's, `row` the roster table's.
 */
import { Baby, Repeat, Star, User } from 'lucide-react'

import { Chip } from '../../kit/Chip'
import { Tooltip } from '../../kit/Tooltip'
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { SHARE_WORDING, shareWordingChip } from './boardLayout'
import { resolveBunkingRequestRuns } from './bunkingRequest'
import { isSingleParent } from './householdIdentity'
import { MarkRuns } from './MarkRun'
import { GLYPH_BASE, NeedGlyphMark } from './NeedGlyph'
import { resolveNeedGlyphs } from './needGlyphs'
import { ShareMarks } from './ShareMarks'

export type MarkSize = 'card' | 'row'

/**
 * What the party asked about sharing: the family share marks, or the adult
 * guest's Jotform marks (kindred#2759) in the same slot. The Jotform marks are
 * absent when the payload withholds the request (no `bunking.manage`) and on
 * any non-adult weekend.
 *
 * `still` draws them without the board's glow and breathe. The Roster tab asks
 * for that (owner, 2026-12-23).
 */
export function RequestMarks({
  party,
  sessionType,
  still = false,
}: {
  party: RosterPartyRow
  sessionType?: string | undefined
  still?: boolean
}) {
  return (
    <>
      <ShareMarks party={party} still={still} />
      {isAdultSessionType(sessionType) && party.bunking_request != null && (
        <MarkRuns runs={resolveBunkingRequestRuns(party.bunking_request)} still={still} />
      )}
    </>
  )
}

/**
 * The four ruled needs, graded once, in `needGlyphs.ts`, then the
 * child-under-two mark. A need the household did not ask for is ABSENT, never
 * dimmed (§6).
 */
export function NeedMarks({
  party,
  unit,
}: {
  party: RosterPartyRow
  unit?: LodgingUnitRow | undefined
}) {
  return (
    <>
      {resolveNeedGlyphs(party, unit).map((glyph) => (
        <NeedGlyphMark
          key={glyph.key}
          glyph={glyph}
          // The household whose own words the tooltip may FETCH for a
          // `bunking.manage` holder once opened — never text carried on the
          // roster payload; see the prop's doc for the containment this
          // respects. `|| null`, not `??`: RosterParty ids serialise as 0,
          // never undefined, and /households/0/medical is not a request
          // worth making — a person-grain party lands here too.
          explainHouseholdCmId={party.grain === 'household' ? party.household_cm_id || null : null}
        />
      ))}

      {/* The child-under-two mark (staff ruling, 2026-08-21). COMPUTED
          server-side from the children's birthdates against the session
          start — `has_infant` is form-declared and 0 across all 3,923
          production family_camp_registrations rows on family weekends, so
          the column could never draw this. False means "nothing known",
          never "no baby": a missing birthdate or session date keeps the
          mark off, the opposite polarity from the bed discount's
          keep-the-bed fallback.

          UNGRADED, like Returning/First-time — a baby is a fact about the
          PARTY, not an ask a cabin can meet or miss, so it is deliberately
          NOT a fifth NEED_GLYPHS entry: no coverage read, no red state,
          ever. It borrows the glyphs' GLYPH_BASE geometry so the row reads
          as one run, and takes its own hue — pink, the 500/400 step the
          four glyph hues use, outside their closed set because this is not
          a need (§6's closure is about needs; the ruling that added this
          mark chose the hue with it). */}
      {party.flags?.has_child_under_two === true && (
        <Tooltip
          // The capacity note rides `has_bed_exempt_child`, which the server
          // derives from the SAME `_consumes_a_bed` call that discounts
          // party_size — so this sentence and the bed count can never
          // disagree (staff ruling 2026-08-21, supersedes kindred#2212's
          // inline per-child icon).
          content={
            party.flags.has_bed_exempt_child === true
              ? 'Child under 2 — under 18 months at the session start, so they don’t count toward capacity'
              : 'Child under 2'
          }
          // Named for the same reason the need glyphs are: the icon is the
          // only carrier. The accessible name stays the short form — it is
          // a test handle, not a second sentence carrier.
          aria-label="Child under 2"
          data-testid="family-card-under-two"
          className={`${GLYPH_BASE} border-border bg-transparent`}
        >
          {/* 14px, one step up from the glyphs' 12px — at 12 the Baby face
              reads as frowning (owner, 2026-08-22). Frame stays GLYPH_BASE. */}
          <Baby className="h-3.5 w-3.5 text-pink-500 dark:text-pink-400" />
        </Tooltip>
      )}
    </>
  )
}

/**
 * "Did not request sharing", for a family that declined and shares a cabin.
 *
 * Keyed off the RESOLVED verdict, not the registration gate. The gate is
 * superseded wherever the Family Camp form answered, so a household that said
 * no at registration and then named a partner is legitimately placed —
 * chipping it "declined" repeats at card level exactly the false positive the
 * slot flag was moved off the gate to avoid. Wording matches the slot: the
 * form has no refusal option.
 *
 * The tone spells `NeedGlyph`'s `WARN_TONE` tokens (pinned by
 * `NeedGlyph.warnTone.test.ts`): two reds for one meaning is how a palette
 * stops meaning anything.
 *
 * ⚠️ THE ONLY WORD CHIP LEFT ON THE CARD, and five others were removed with
 * their tones and must not come back as decoration (kindred#2072 struck the
 * first three; the 2026-08-22 ruling the last two): `Private bathroom` and
 * `Power` (the need glyphs now), `Fit not verified`, `Whole building` (it
 * survives on the MAP), `Wants to share` and `Near another family`
 * (`ShareMarks`' cluster).
 */
export function DeclinedShareChip({
  party,
  sharedSlot,
}: {
  party: RosterPartyRow
  sharedSlot: boolean
}) {
  if (!sharedSlot || party.share?.eligibility !== 'declined') return null
  return (
    <Chip shape="full-1.5x0.5-xs-sb+f+nowrap" tone="red-100.red-800.d-red-950_50.red-300">
      {shareWordingChip(SHARE_WORDING.declined)}
    </Chip>
  )
}

const HISTORY_SIZE: Record<MarkSize, { trigger: string; icon: string }> = {
  /* ⚠️ 20px, AND R3 FIRST RULED 16 (owner, 2026-08-20, having seen the two at
     4×). On the card this mark shares its row with the need glyphs, which are
     20px chips, and `items-end` bottom-aligns it against them: at 16px its
     13.33px of ink sat 5.33px below the chips' top edge and 1.33px above their
     bottom, so the one mark here that is NOT an ask read as smaller and lower
     than the asks beside it. 20px puts the ink 1.67px inside each edge, level
     with the run, and costs no height — the chips already set the row at 20px.

     A 20px BOX around the 16px icon was the other candidate: it centres the
     ink vertically but moves it from 2px to 4px off the card's right content
     edge. Rejected on that trade.

     `pl-1.5` is the review artifact's own 6px, and it earns its place: without
     it the mark sits 4px from the last chip — the row gap alone — and reads as
     the end of the chip run rather than as a separate mark pinned to the corner.

     The vocabulary doc's §2 carries the size and this reason; if one of them
     moves, move both. */
  card: { trigger: 'ml-auto flex-shrink-0 pl-1.5', icon: 'h-5 w-5' },
  /* Beside a 14px name, not a run of chips, so 16px (owner's mock, 2026-12-23). */
  row: { trigger: 'flex-shrink-0', icon: 'h-4 w-4' },
}

/**
 * R3 — Returning / First-time as an icon with no text label.
 *
 * "Returning" and "First-time" spelled out cost two of the widest chips on the
 * card to say something staff read as a glance, and they said it on EVERY
 * household card: 279 returning against 123 first-time, so the pair is never
 * absent and never discriminating in the way a chip's position implies.
 *
 * BOTH GRAINS since kindred#2767 (owner ruling 2026-09-23: one returning rule,
 * by program family). It used to be household-only, because `is_returning` was
 * untracked at person grain; the server now computes it for an adult weekend
 * guest from any prior enrolled adult session, by the guest's own id. The noun
 * follows the grain: a person-grain party is a GUEST, never a family.
 *
 * A tooltip because the icon carries no words, on the same primitive the
 * glyphs use.
 */
export function HistoryMark({ party, size }: { party: RosterPartyRow; size: MarkSize }) {
  const isReturning = party.is_returning === true
  const label = `${isReturning ? 'Returning' : 'First-time'} ${party.grain === 'household' ? 'family' : 'guest'}`
  const Icon = isReturning ? Repeat : Star
  const look = HISTORY_SIZE[size]
  return (
    <Tooltip
      content={label}
      // Named for the same reason the need glyphs are: R3 took the words
      // away, so the icon is the only carrier left.
      aria-label={label}
      data-testid="family-card-history"
      // ⚠️ `green`, NOT `forest`, AND THAT WAS MEASURED (owner ruling
      // 2026-08-20). R3 takes the words away, so colour is the ONLY thing
      // separating these two marks — and `forest-700` resolves to
      // `#003917` against a `--foreground` of `#0c3125`: a contrast of
      // **1.08 : 1** between the mark and the card's own text. Returning
      // fires on 279 households of 402, so the common mark was the one
      // nobody could see, while First-time's amber sat at 2.82 : 1.
      // `green-700` is 2.87 : 1, is the review artifact's own `--ret`, and
      // is the ramp `AssignFamilyModal`'s `fits` verdict already uses — so
      // the board carries ONE semantic green. `forest` keeps what it has
      // always been: the lodge's chrome, not a status.
      className={`${look.trigger} ${
        isReturning ? 'text-green-700 dark:text-green-300' : 'text-amber-700 dark:text-amber-300'
      }`}
    >
      <Icon className={look.icon} />
    </Tooltip>
  )
}

const ONE_ADULT_SIZE: Record<MarkSize, string> = {
  /* ⚠️ INLINE, INSIDE THE NAMES — not a flex sibling of them, and the
     difference is 2.25px of visible jitter.

     The first version wrapped the icon and the names in a flex box. An `<svg>`
     has NO BASELINE, so that wrapper's baseline was synthesised from the
     icon's bottom edge, and line 2's `items-baseline` then dropped the
     right-anchored cabin 2.25px below the adult names — but ONLY on the cards
     carrying this mark, so a column of cards showed the cabin jittering.
     Measured across 30 live cards: 2.25px with the mark, 0 without.

     Inline, the span's baseline is the text's own and the two halves of line 2
     sit level again. It is also what the review artifact does.

     ⚠️ SIZED AND ALIGNED TO THE CAPITAL BESIDE IT, NOT TO THE LINE BOX (owner,
     2026-08-20). It was `h-3 w-3` —12px — hung from `align-text-bottom`, which
     is the DESCENDER line, not the baseline. Measured in Chromium against the
     real font: the lucide `user` glyph inks from y=2 to y=22 of its 24 viewBox
     (circle top 7−4−1, shoulder bottom 21+1), so that box put the head 0.75px
     BELOW the cap-top of the S it stands before and ran 2.75px BELOW the
     baseline. The owner read both off the screen before any of this was
     measured.

     `align-baseline` puts the box's bottom ON the baseline, which alone stops
     the ink dipping under the letters at any size. 9px is then the size whose
     ink top lands on the cap: +0.50px above it, against +1.42 at 10px and
     +2.33 at 11px. The artifact's own mark is 11px at `vertical-align:-1px`
     and measures +1.33 / −0.17; the owner wanted the top ON the S, and this is
     nearer.

     The jitter above stays fixed: at 9px the box sits wholly inside a 16.5px
     line box, so it grows nothing. */
  card: 'mr-0.5 inline h-[9px] w-[9px] align-baseline',
  /* Before a count ("1 adult · 2 children"), at the size of the owner's mock. */
  row: 'mr-1 inline h-3 w-3 align-[-1px]',
}

/**
 * The single-parent mark. AMBER, and specifically First-time's amber: one
 * language for "notice this household" across both marks (Sa).
 */
export function OneAdultMark({ party, size }: { party: RosterPartyRow; size: MarkSize }) {
  if (!isSingleParent(party)) return null
  return (
    <User
      data-testid="family-card-single-parent"
      className={`${ONE_ADULT_SIZE[size]} text-amber-700 dark:text-amber-300`}
    />
  )
}
