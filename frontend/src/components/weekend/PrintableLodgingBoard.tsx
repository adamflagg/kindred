import { formatDateLook } from '../../kit/dateFormats'
import { FileText } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'

import type { LodgingUnitRow, PartyChildRow, RosterPartyRow } from '../../types/lodging'
import { displayTruncatedAge } from '../../utils/age'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { guestsAndBeds, occupancyClaim } from './adultCapacity'
import { adultRegLabel } from './adultReg'
import { buildBoard, slotOccupancy } from './boardLayout'
import { attendingAdults } from './householdIdentity'
import { partyKey } from './partyKey'
import { effectiveSleeps } from './rosterAttention'
import { coveringWriteIns, writeInDemand, writeInEntries, writeInOccupantLabel } from './writeIn'

/**
 * The weekend lodging board on paper (OD-52): Letter landscape, white in
 * either theme, one section per board area and one box per drawn unit.
 *
 * Everything about WHICH areas, units and occupants appear comes from
 * `buildBoard` and `slotOccupancy` — the board's own model — so the paper can
 * never disagree with the screen. This file only decides how a party reads as
 * lines of names.
 *
 * Hidden on screen (`hidden print:block`); the caller hides the screen board
 * with `print:hidden`. The page size and chrome rules are in index.css under
 * `[data-print-lodging-board]`.
 */
export interface PrintableLodgingBoardProps {
  parties: RosterPartyRow[]
  units: LodgingUnitRow[]
  /** The weekend's identity name, e.g. "Family Camp 2" (`sessionName(..., 'identity')`). */
  weekendName: string
  year: number
  /** As `LodgingBoard` takes it: decides the write-in arithmetic, as on the card. */
  sessionType?: string
}

interface PrintLine {
  key: string
  text: string
  adultReg: boolean
  child: boolean
}

function formatPrintDate(date: Date): string {
  return formatDateLook(date, 'usMonthDayYear')
}

/** One string, so the print handler can rewrite it as one text node. */
function subLineText(date: Date, includes: string | null): string {
  return `Printed ${formatPrintDate(date)}${includes === null ? '' : ` · includes ${includes}`}`
}

/**
 * Youngest first, unknown ages last — the card's order. Not `childrenRun`,
 * because that lifts a shared surname off the names and the paper prints each
 * child's full name on its own line.
 */
function childLines(children: readonly PartyChildRow[], partyId: string): PrintLine[] {
  const known = children.filter((c) => c.age !== null && c.age !== undefined)
  const unknown = children.filter((c) => c.age === null || c.age === undefined)
  known.sort((a, b) => (a.age ?? 0) - (b.age ?? 0))
  return [...known, ...unknown].map((child, index) => {
    // `||`: a nameless child arrives as '', which `??` would let through.
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    const name = child.display_name || 'Unnamed camper'
    return {
      key: `${partyId}:c:${String(child.person_cm_id ?? index)}`,
      text:
        child.age === null || child.age === undefined
          ? name
          : `${name} (${displayTruncatedAge(child.age)})`,
      adultReg: false,
      child: true,
    }
  })
}

/** Attending adults, then children. An Adult Reg own card marks every adult on it. */
function partyLines(party: RosterPartyRow): PrintLine[] {
  const partyId = partyKey(party)
  const ownCard = party.adult_reg === true
  const children = childLines(party.children ?? [], partyId)

  if (party.grain !== 'household') {
    return [
      { key: `${partyId}:a`, text: party.display_name ?? '', adultReg: ownCard, child: false },
      ...children,
    ]
  }
  const adults = attendingAdults(party).map((adult, index) => ({
    key: `${partyId}:a:${String(adult.adult_number ?? index)}`,
    text: adult.display_name ?? '',
    adultReg: ownCard || adult.adult_reg === true,
    child: false,
  }))
  // Nobody to name at all: fall back to the household's own name, as the card does.
  if (adults.length === 0 && children.length === 0) {
    return [{ key: `${partyId}:n`, text: party.display_name ?? '', adultReg: false, child: false }]
  }
  return [...adults, ...children]
}

function AdultRegMark() {
  return (
    <FileText
      className="ml-[3px] inline h-2.5 w-2.5 align-[-1px] text-[#44403c]"
      strokeWidth={2.25}
    />
  )
}

export function PrintableLodgingBoard({
  parties,
  units,
  weekendName,
  year,
  sessionType = '',
}: PrintableLodgingBoardProps) {
  const isAdult = isAdultSessionType(sessionType)
  const subLineRef = useRef<HTMLDivElement>(null)
  const adultRegName = adultRegLabel(weekendName)
  const board = useMemo(() => buildBoard(parties, units), [parties, units])
  // What PRINTS, not what is on the roster: an unplaced card is not on the
  // paper, so the header and the footnote both read the drawn slots.
  const printedAdultReg = board.areas.some((area) =>
    area.slots.some((slot) =>
      slot.parties.some((party) => partyLines(party).some((l) => l.adultReg))
    )
  )
  const includes = printedAdultReg ? adultRegName : null

  // The paper is white whichever theme staff are on: the theme is a class on
  // <html>, so it comes off for the print and goes back after (the
  // AnalyticsPrintFrame pattern). The stamp is rewritten at print time
  // because a board tab can stay open for days.
  useEffect(() => {
    let wasDark = false
    const before = () => {
      const root = document.documentElement
      wasDark = root.classList.contains('dark')
      root.classList.remove('dark')
      // The text node's value, not the div's textContent: React keeps a
      // reference to that node and must find it still there afterwards.
      const text = subLineRef.current?.firstChild
      if (text) text.nodeValue = subLineText(new Date(), includes)
    }
    const after = () => {
      if (wasDark) document.documentElement.classList.add('dark')
      wasDark = false
    }
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
      after()
    }
  }, [includes])

  return (
    <div data-print-lodging-board className="hidden bg-white p-1 text-[#111] print:block">
      <div className="mb-3 flex items-end justify-between border-b-2 border-[#1c1917] pb-2">
        <div>
          <div className="text-[17px] font-bold text-[#166534]">{`${weekendName} · Lodging`}</div>
          <div ref={subLineRef} className="mt-0.5 text-[11px] text-[#57534e]">
            {subLineText(new Date(), includes)}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[12px] font-bold">{weekendName}</div>
          <div className="text-[10.5px] text-[#57534e]">{`${String(year)} season`}</div>
        </div>
      </div>

      {board.areas.map((area) => (
        <section key={area.key} data-print-area>
          <div
            data-print-area-name
            className="mt-3 mb-1.5 border-b border-[#e7e5e4] pb-0.5 text-[10.5px] font-bold tracking-[.08em] text-[#57534e] uppercase"
          >
            {area.name}
          </div>
          <div className="grid grid-cols-4 gap-2">
            {area.slots.map((slot) => {
              const { occupants } = slotOccupancy(slot, units)
              const beds = effectiveSleeps(slot.unit, units)
              // The card's own write-in reading (`LodgingUnitCard`): the names
              // from `writeInEntries`, the count from `writeInDemand`'s
              // `sized`, and the em dash where a write-in holds the room with
              // no recorded size on a family weekend.
              const writeIns = writeInEntries(slot.unit)
              const claim = occupancyClaim(slot.unit, beds, isAdult)
              const { sized: writeInPeople } = writeInDemand(
                claim.limit,
                coveringWriteIns(slot.unit),
                isAdult
              )
              const wholesaleWriteIn =
                !isAdult && writeIns.length > 0 && occupants + writeInPeople === 0
              const people = occupants + writeInPeople
              const figure = wholesaleWriteIn ? '—' : String(people)
              // The card's corner figure, against the same claim (kindred#2765):
              // an adult weekend's shared cabin reads against its 8 guests, and
              // its other lodging has no limit, so guests and beds side by side
              // rather than a fraction that would read as over-full.
              const fullness =
                claim.kind === 'none'
                  ? guestsAndBeds(people, beds)
                  : `${figure}/${claim.limit === null ? '—' : String(claim.limit)}`
              return (
                <div
                  key={slot.unit.code}
                  data-print-unit={slot.unit.code}
                  className="min-h-[70px] break-inside-avoid rounded-[3px] border border-[#d6d3d1] px-2 py-1.5 text-[11.5px]"
                >
                  <div className="mb-1 flex justify-between gap-2 border-b border-[#e7e5e4] pb-[3px] text-[12px] font-bold">
                    <span>{slot.unit.name}</span>
                    <span className="font-normal whitespace-nowrap text-[#57534e] tabular-nums">
                      {fullness}
                    </span>
                  </div>
                  {slot.parties.length === 0 && writeIns.length === 0 && (
                    <div className="text-[#a8a29e] italic">Empty</div>
                  )}
                  {slot.parties.map((party, index) => (
                    <div
                      key={partyKey(party)}
                      className={`py-0.5 ${index > 0 ? 'border-t border-dotted border-[#d6d3d1]' : ''}`}
                    >
                      {partyLines(party).map((line) => (
                        <div
                          key={line.key}
                          data-print-person
                          className={line.child ? 'text-[#44403c]' : undefined}
                        >
                          {line.text}
                          {line.adultReg && <AdultRegMark />}
                        </div>
                      ))}
                    </div>
                  ))}
                  {writeIns.map((entry, index) => (
                    <div
                      key={`w:${entry.key}`}
                      data-print-person
                      data-print-write-in
                      className={`py-0.5 ${
                        slot.parties.length > 0 || index > 0
                          ? 'border-t border-dotted border-[#d6d3d1]'
                          : ''
                      }`}
                    >
                      {writeInOccupantLabel(entry.occupant)}
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        </section>
      ))}

      {printedAdultReg && (
        <div className="mt-3 text-[10.5px] text-[#57534e]">
          <AdultRegMark />
          {` ${adultRegName}: registered on the Adult Reg form, counted separately in metrics, and housed here.`}
        </div>
      )}
    </div>
  )
}
