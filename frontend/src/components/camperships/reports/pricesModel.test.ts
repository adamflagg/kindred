/** Prices beside aid, a row a season (kindred#3668; the approved mock of 2026-12-23): its columns, cells and words. */
import { describe, expect, it } from 'vitest'

import { copyText, csvLines, headerTexts, reportCsv, reportText } from '../../../kit/report'
import { PRICES, pricesRow } from './pricesFixtures'
import { pricesColumns, pricesHeading, pricesRows, unpricedWords } from './pricesModel'

const noNotes = () => null

describe('prices beside aid: the columns', () => {
  it("are the mock's, in its five groups, the first percentage in bold", () => {
    expect(headerTexts(pricesColumns(noNotes))).toEqual([
      'Season',
      'Price · Average a day',
      'Price · vs year before',
      'Fees and aid · Fees',
      'Fees and aid · Aid',
      'How much aid covers · % of all fees',
      "How much aid covers · % of recipients' fees",
      'How much aid covers · % of campers',
      'Enrolled · Campers',
      'Enrolled · New',
      'Waitlist · Waitlisted',
      'Waitlist · No spot at all',
    ])
    expect(
      pricesColumns(noNotes)
        .filter((c) => c.strong)
        .map((c) => c.header)
    ).toEqual(['% of all fees'])
  })

  it('writes every column on screen, in Copy and in the CSV', () => {
    expect(pricesColumns(noNotes).filter((c) => c.csvOnly ?? c.exportOnly)).toEqual([])
  })

  it('numbers the header each note belongs to', () => {
    const asked: string[] = []
    pricesColumns((key) => {
      asked.push(key)
      return null
    })
    expect(asked).toEqual([
      'prices_per_day',
      'prices_fees',
      'prices_aid',
      'prices_cover',
      'prices_who',
      'prices_waitlist',
    ])
  })
})

describe('prices beside aid: the rows', () => {
  const words = (index: number) => pricesRows(PRICES)[index]?.cells.map(reportText)

  it('reads a finished season', () => {
    expect(words(1)?.slice(0, 3)).toEqual(['2026', '$252', '+4.8%'])
    expect(words(1)?.slice(5)).toEqual(['11.0%', '38.0%', '29.5%', '1,461', '160', '68', '31'])
  })

  it('says a live season is to date, and a fall in price with its sign', () => {
    expect(words(2)?.slice(0, 3)).toEqual(['2027 · to date', '$247', '−1.8%'])
  })

  it('draws what is not known as a dash and writes it as a blank, never 0', () => {
    const blank = pricesRow({
      price_per_day: null,
      price_change_pct: null,
      fees: null,
      aid: null,
      aid_pct_of_fees: null,
      aid_pct_of_recipient_fees: null,
      pct_of_campers: null,
      enrolled: null,
      new: null,
      waitlisted: null,
      no_spot: null,
    })
    const cells = pricesRows({ ...PRICES, rows: [blank] })[0]?.cells.slice(1) ?? []
    expect(cells).toHaveLength(11)
    expect(new Set(cells.map(reportText))).toEqual(new Set(['—']))
    expect(new Set(cells.map(reportCsv))).toEqual(new Set(['']))
  })

  it('keeps a real 0 a 0', () => {
    expect(reportText(pricesRows(PRICES)[2]?.cells[4] ?? { kind: 'text', value: 'missing' })).toBe(
      '$0'
    )
  })

  it('draws whole dollars and exports the exact figure', () => {
    const fees = pricesRows(PRICES)[1]?.cells[3]
    if (fees === undefined) throw new Error('fixture')
    expect(reportText(fees)).toBe('$1,673,576')
    expect(reportCsv(fees)).toBe('1673576.25')
  })

  it('writes the changes and shares as plain numbers in the CSV', () => {
    const cells = pricesRows(PRICES)[2]?.cells ?? []
    expect(cells.slice(0, 3).map(reportCsv)).toEqual(['2027 · to date', '247', '-1.8'])
  })
})

describe('prices beside aid: its words', () => {
  it('heads Copy and the CSV with its title and season, no P or r', () => {
    const heading = pricesHeading(PRICES)
    expect(heading).toMatchObject({
      title: 'Prices beside aid, year over year',
      season: 2027,
      figuresOn: '2027-06-03',
      basis: null,
    })
    const columns = pricesColumns(noNotes)
    expect(copyText(heading, columns, pricesRows(PRICES))).toContain('2026\t$252\t+4.8%')
    expect(csvLines(heading, columns, pricesRows(PRICES), '/x').flat()).toContain(
      'Price · Average a day'
    )
  })

  it('names a season whose fees are blank for want of a price, and nothing otherwise', () => {
    expect(unpricedWords(PRICES)).toBeNull()
    const one = { ...PRICES, rows: [pricesRow({ year: 2024, unpriced: ['Session 2'] })] }
    expect(unpricedWords(one)).toBe(
      'Blank for want of a price: 2024 (Session 2). A total without it would read too low.'
    )
    const two = {
      ...PRICES,
      rows: [
        pricesRow({ year: 2024, unpriced: ['Session 2', 'Session 3'] }),
        pricesRow({ year: 2025, unpriced: ['Quest 1'] }),
      ],
    }
    expect(unpricedWords(two)).toContain('2024 (Session 2, Session 3) · 2025 (Quest 1)')
  })
})
