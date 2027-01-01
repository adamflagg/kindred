/**
 * Tests for BunkingLegend component.
 *
 * Pins the contract between what the bunking board renders and what the legend
 * documents. Each icon-key that CamperCard or BunkCard can render must have a
 * corresponding entry in the legend. This test fails if someone adds a new
 * indicator without updating the legend.
 */
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect } from 'vitest'
import { BunkingLegendButton, WeekendLegendButton } from './BunkingLegend'
import { KIT_GLYPH_BTN_ON_GREEN } from '../kit/tokens'
import { BATHHOUSE_BLUE, CONSENT_AMBER } from './weekend/mapColors'
import { cssValueUsesColor } from '../test/test-helpers'
import { TRACK_TONE } from '../kit/charts/chartLook'
import { BUNK_NODE_COLORS, CROSS_SCOPE_NODE_COLOR, FIRST_YEAR_RING_COLOR } from './bunkGraphStyles'
import { EDGE_COLORS } from './graph/constants'
import { StaffRequestMark, UnmetRequestsMark } from './camperMarks'

/** Every case here goes through `BunkingLegendButton`, not a direct
 *  `isOpen`/`onClose`-controlled render (kindred#2158): the file's own
 *  default export existed for that direct render, but nothing in production
 *  ever used it — `SessionHeader.tsx` always goes through the button — so it
 *  read as load-bearing on a skim when it was dead. Routing through the
 *  button keeps this suite's actual job, pinning CamperCard/BunkCard
 *  indicators against what the legend documents, while exercising the one
 *  path that's real. */
async function openLegend() {
  render(<BunkingLegendButton />)
  await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
}

/** The row of the guide with this title: its picture and its words. */
const row = (title: string) =>
  screen.getByText(title, { selector: 'p' }).closest('.gap-4') as HTMLElement
/** The picture in front of these words inside a row. */
const beside = (title: string, words: string) =>
  within(row(title)).getByText(words).previousElementSibling as Element

describe("the Visual Guide shows the board's and the graph's own colors", () => {
  it.each([
    ['Mutual', EDGE_COLORS['request'], false],
    ['One-way', EDGE_COLORS['request'], true],
    ["Don't bunk with", EDGE_COLORS['not_bunk_with'], true],
  ])("draws the cabin graph's line for %s", async (words, color, dashed) => {
    await openLegend()
    const line = beside('Social Graph', words).querySelector('line')
    expect(line).toHaveAttribute('stroke', color)
    expect(line?.hasAttribute('stroke-dasharray')).toBe(dashed)
  })

  it.each([
    ['Has connections', 'backgroundColor', BUNK_NODE_COLORS.hasConnections],
    ['No connections', 'backgroundColor', BUNK_NODE_COLORS.noConnections],
    ['In another bunk / unassigned', 'backgroundColor', CROSS_SCOPE_NODE_COLOR],
    ['First year', 'borderColor', FIRST_YEAR_RING_COLOR],
  ] as const)("draws the cabin graph's dot for %s", async (words, where, color) => {
    await openLegend()
    expect(beside('Social Graph', words)).toHaveStyle({ [where]: color })
  })

  it('no longer says that the lines are green and amber', async () => {
    await openLegend()
    expect(row('Social Graph').textContent).not.toMatch(/green|amber/i)
  })

  it.each([
    ['<70%', 'green'],
    ['70-90%', 'yellow'],
    ['90-100%', 'orange'],
    ['Over', 'red'],
  ] as const)('fills the capacity bar at %s as the board does', async (words, tone) => {
    await openLegend()
    expect(beside('Capacity Bar', words)).toHaveClass(TRACK_TONE[tone])
  })

  it("draws a camper card's own two request marks", async () => {
    await openLegend()
    for (const [title, mark] of [
      ['Unsatisfied Requests', <UnmetRequestsMark key="p" />],
      ['Unsatisfied Staff Request', <StaffRequestMark key="s" />],
    ] as const) {
      const { container } = render(mark)
      expect(container.querySelector('svg')).not.toBeNull()
      expect(row(title).innerHTML).toContain(container.innerHTML)
    }
  })

  it('shows a locked cabin, and the live badge with the word it has on the page', async () => {
    await openLegend()
    expect(row('Locked Cabin').querySelector('.ring-amber-400\\/70')).not.toBeNull()
    // The green heading says "CampMinder" since 2026-12-28; its CM badge is gone.
    expect(within(row('Production Mode')).getByText('CampMinder')).toBeInTheDocument()
    expect(screen.queryByText('Live')).toBeNull()
  })
})

describe('BunkingLegend', () => {
  it('starts closed, behind a trigger button', () => {
    render(<BunkingLegendButton />)
    expect(screen.queryByText('Visual Guide')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /show visual guide/i })).toBeInTheDocument()
  })

  it('renders when the trigger is clicked', async () => {
    await openLegend()
    expect(screen.getByText('Visual Guide')).toBeInTheDocument()
  })

  describe('Camper card indicators — must match CamperCard.tsx rendering', () => {
    it('documents the unfulfilled-request warning (orange triangle)', async () => {
      await openLegend()
      // CamperCard shows AlertTriangle when totalRequests > 0 && satisfiedCount === 0
      expect(screen.getByText(/unsatisfied requests/i)).toBeInTheDocument()
    })

    it('documents the friend-group lock icon with count', async () => {
      await openLegend()
      // CamperCard shows Lock + group size when lockState === 'locked'
      // Use getAllByText since "friend group" appears in both heading and description
      expect(screen.getAllByText(/friend group/i).length).toBeGreaterThan(0)
    })

    it('documents the pending-selection amber glow', async () => {
      await openLegend()
      // CamperCard applies pending-lock-glow + border-amber-400 when lockState === 'pending'
      expect(screen.getByText(/pending selection/i)).toBeInTheDocument()
    })

    it('documents the group name glow', async () => {
      await openLegend()
      // CamperCard applies text-shadow glow to camper name when in a locked group
      expect(screen.getByText(/group name glow/i)).toBeInTheDocument()
    })

    it('documents gender-coded card backgrounds', async () => {
      await openLegend()
      // CamperCard applies blue/pink/purple background from getGenderColorClasses()
      // Must have a dedicated heading entry — not just a passing mention
      expect(screen.getByText('Gender Card Color')).toBeInTheDocument()
    })

    it('documents the last-year history indicator', async () => {
      await openLegend()
      // CamperCard shows historyDisplay text (e.g. "S1 B-4") when getLastYearHistory returns data
      expect(screen.getByText('Prior-Year History')).toBeInTheDocument()
    })
  })

  describe('Bunk card indicators — must match BunkCard.tsx rendering', () => {
    it('documents the capacity utilization bar', async () => {
      await openLegend()
      // BunkCard renders BunkUtilizationBar with green/yellow/orange/red colors
      expect(screen.getByText(/capacity bar/i)).toBeInTheDocument()
    })

    it('documents the social graph button', async () => {
      await openLegend()
      // BunkCard renders Network icon button when onShowSocialGraph is provided
      expect(screen.getByText(/social graph/i)).toBeInTheDocument()
    })

    it('documents bunk warning indicators', async () => {
      await openLegend()
      // BunkCard shows red border + ⚠️ on ageGapWarning, gradeRatioWarning, etc.
      expect(screen.getByText(/bunk warnings/i)).toBeInTheDocument()
    })

    it('says a cabin all in one grade gets no warning for it', async () => {
      await openLegend()
      // BunkCard checks the share of each grade only in a cabin with two grades or more
      expect(
        within(row('Bunk Warnings')).getByText(
          'More than 67% from one grade, when the cabin has more than one'
        )
      ).toBeInTheDocument()
    })

    it('says a cabin with a grade skipped gets a warning', async () => {
      await openLegend()
      expect(
        within(row('Bunk Warnings')).getByText('Non-adjacent grades, as 4th and 6th without 5th')
      ).toBeInTheDocument()
    })

    it('says an all-gender cabin warns only about its capacity', async () => {
      await openLegend()
      // BunkCard leaves the age and grade warnings off a cabin that mixes them on purpose
      expect(
        within(row('Bunk Warnings')).getByText('All-gender cabins only warn when over capacity.')
      ).toBeInTheDocument()
    })

    it('documents the invalid drop target grey-out', async () => {
      await openLegend()
      // BunkCard applies opacity-40 when dropDisabled && activeDragCamper
      expect(screen.getByText(/invalid drop target/i)).toBeInTheDocument()
    })

    it('documents the active drop target highlight', async () => {
      await openLegend()
      // BunkCard applies ring-primary ring-2 when isOver (camper being dragged over bunk)
      // Must have a dedicated entry describing the highlighted / hover state
      expect(
        screen.getByText(
          /active drop|drop.*highlight|highlighted.*bunk|hover.*bunk|dragging.*over/i
        )
      ).toBeInTheDocument()
    })
  })

  describe('Working modes', () => {
    it('documents draft scenario mode', async () => {
      await openLegend()
      expect(screen.getByText(/scenario mode/i)).toBeInTheDocument()
    })

    it('documents production / live mode', async () => {
      await openLegend()
      expect(screen.getByText(/production mode/i)).toBeInTheDocument()
    })
  })

  /** kindred#2156: the guide is built on `ui/Modal` rather than hand-rolled
   *  chrome, so it must pick up Modal's Escape handler, its `document.body`
   *  portal and its named close button. */
  describe('built on ui/Modal (kindred#2156)', () => {
    it('closes on Escape', async () => {
      await openLegend()
      expect(screen.getByText('Visual Guide')).toBeInTheDocument()

      fireEvent.keyDown(document, { key: 'Escape' })

      // Awaited since spec 1c: the dialog outlives close by Modal's exit fade.
      await waitFor(() => expect(screen.queryByText('Visual Guide')).not.toBeInTheDocument())
    })

    it('renders via a portal into document.body, not the trigger container', async () => {
      const { container } = render(<BunkingLegendButton />)
      await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))

      expect(container.querySelector('[role="dialog"]')).toBeNull()
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('has a close button with an accessible name', async () => {
      await openLegend()
      expect(screen.getByRole('button', { name: /close modal/i })).toBeInTheDocument()
    })
  })
})

/**
 * The weekend's own Visual Guide (kindred#1997) — the same shell BunkingLegend
 * uses, DRY'd rather than copied, with entirely different sections: the three
 * rows moved out of the map's own legend, plus the board's shared-consent
 * ring. None of summer's camper/bunk/scenario content belongs here — a
 * weekend has no friend groups, gender cards or AG grade ratios.
 */
describe('WeekendLegendButton', () => {
  it("wears the Summer board header's guide button", () => {
    // Owner, 2026-12-28, question 287: both boards have the green band.
    render(<WeekendLegendButton />)
    expect(screen.getByTitle('Show visual guide').className).toBe(KIT_GLYPH_BTN_ON_GREEN)
  })

  it('starts closed, behind a trigger button', () => {
    render(<WeekendLegendButton />)
    expect(screen.queryByText('Visual Guide')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /show visual guide/i })).toBeInTheDocument()
  })

  it('opens the guide on click', async () => {
    render(<WeekendLegendButton />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
    expect(screen.getByText('Visual Guide')).toBeInTheDocument()
  })

  it('documents the staff-cabin dashed square moved off the map', async () => {
    render(<WeekendLegendButton />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
    expect(screen.getByText(/staff cabin/i)).toBeInTheDocument()
  })

  it('documents the near-bathhouse blue dot moved off the map', async () => {
    render(<WeekendLegendButton />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
    expect(screen.getByText(/near bathhouse/i)).toBeInTheDocument()
  })

  it('documents the area-colour hue moved off the map', async () => {
    render(<WeekendLegendButton />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
    expect(screen.getByText(/area colou?r/i)).toBeInTheDocument()
  })

  it("documents the board's own shared-consent ring alongside the map rows", async () => {
    // Not one of the three moved rows — the board's own signal, included per
    // the issue's "alongside them".
    render(<WeekendLegendButton />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
    expect(screen.getByText(/not consented/i)).toBeInTheDocument()
  })

  it('draws its swatches from the SAME colour tokens the map itself uses, not a re-typed copy', async () => {
    // code review on #1997 flagged the original literal duplication as a
    // drift risk; `mapColors.ts` is the single source both this guide and
    // `LodgingMap.tsx`/`MapUnitPopover.tsx` import from now. Checked via
    // `.style` properties, matching how `LodgingMap.test.tsx` pins the same
    // tokens — jsdom re-serialises a hex `background-color` to `rgb(...)`,
    // so an attribute-string match on the hex literal would false-negative.
    render(<WeekendLegendButton />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
    const swatches = [...document.querySelectorAll<HTMLElement>('[style]')]

    // jsdom re-serialises a hex `background-color` to `rgb(...)`, so a probe
    // element run through the SAME normalisation is what makes this an
    // honest "same token" check rather than a hardcoded rgb() guess.
    const probe = document.createElement('div')
    probe.style.backgroundColor = BATHHOUSE_BLUE
    expect(swatches.some((el) => el.style.backgroundColor === probe.style.backgroundColor)).toBe(
      true
    )
    // Whether jsdom keeps the hex inside a `box-shadow` depends on its version,
    // so match either spelling of the token, as `LodgingMap.test.tsx` does for
    // `CONSENT_AMBER` on the mark's own ring.
    expect(swatches.some((el) => cssValueUsesColor(el.style.boxShadow, CONSENT_AMBER))).toBe(true)
  })

  it('carries none of the summer-only camper/bunk content', async () => {
    // Pins the DRY move being sections, not a copy of the file: reusing
    // CAMPER_SECTIONS here would smuggle friend groups onto a weekend.
    render(<WeekendLegendButton />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
    expect(screen.queryByText(/friend group/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/gender card/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/scenario mode/i)).not.toBeInTheDocument()
  })

  it('closes on "Got it"', async () => {
    render(<WeekendLegendButton />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
    await userEvent.click(screen.getByRole('button', { name: /got it/i }))
    // Awaited since spec 1c: the dialog outlives close by Modal's exit fade.
    await waitFor(() => expect(screen.queryByText('Visual Guide')).not.toBeInTheDocument())
  })

  it('closes on Escape (kindred#2156)', async () => {
    render(<WeekendLegendButton />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
    expect(screen.getByText('Visual Guide')).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })

    // Awaited since spec 1c: the dialog outlives close by Modal's exit fade.
    await waitFor(() => expect(screen.queryByText('Visual Guide')).not.toBeInTheDocument())
  })

  it('renders via a portal into document.body, not the trigger container (kindred#2156)', async () => {
    const { container } = render(<WeekendLegendButton />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))

    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

/**
 * The BOARD's own guide — the Housing tab, and only it (2026-09-02).
 *
 * Split out because one list could not be honest about two surfaces, and the
 * dashed edge is the mark that forced it: an empty room on a board card
 * (`LodgingUnitCard`'s `dashed = parties.length === 0`), staff housing on the
 * map (`LodgingMap`'s `borderStyle`, keyed on `inventory_class`). The single
 * list said "staff cabin", so board staff were told the rooms they most need to
 * fill are rooms they must not touch.
 *
 * `docs/reference/weekend-card-vocabulary.md` §§1-2 is the source of truth for
 * every mark asserted here.
 */
describe('WeekendLegendButton on the board', () => {
  async function openGuide(view?: string) {
    render(view === undefined ? <WeekendLegendButton /> : <WeekendLegendButton view={view} />)
    await userEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
  }

  it('calls the dashed edge an EMPTY ROOM, which is what it means on a card', async () => {
    // 🚨 The correction this split exists for. The board draws the dashes on
    // `parties.length === 0` — a room to fill — and the old copy called it
    // permanent staff housing, which is the opposite instruction.
    await openGuide('housing')
    expect(screen.getByText(/empty room/i)).toBeInTheDocument()
    expect(screen.queryByText(/staff cabin/i)).not.toBeInTheDocument()
  })

  it('leaves the other tabs on the wording they had', async () => {
    // The map genuinely does draw a dashed square for staff housing, so its
    // guide is not wrong — only unreworked. A split that silently blanked it
    // would trade one inaccuracy for a gap.
    await openGuide('map')
    expect(screen.getByText(/staff cabin/i)).toBeInTheDocument()
    expect(screen.queryByText(/empty room/i)).not.toBeInTheDocument()
  })

  it('falls back to the older list when no tab is named', async () => {
    await openGuide()
    expect(screen.getByText(/staff cabin/i)).toBeInTheDocument()
  })

  it("documents the family card's three mark families", async () => {
    // The share answer, the who-to-be-near cluster and the need glyphs — none
    // of which the old list mentioned at all, and between them most of what a
    // family card actually draws.
    await openGuide('housing')
    expect(screen.getByText(/share answer/i)).toBeInTheDocument()
    expect(screen.getByText(/who they asked to be near/i)).toBeInTheDocument()
    expect(screen.getByText('What they asked for')).toBeInTheDocument()
  })

  it('says an unrecorded answer reads as unmet, not as met', async () => {
    // The one non-obvious rule in the glyph grading, and the one staff would
    // otherwise read backwards: red on a room nobody has assessed is a refusal
    // to claim, not a claim of absence.
    await openGuide('housing')
    expect(screen.getByText(/will not claim a cabin meets a need/i)).toBeInTheDocument()
  })

  it('documents the three drag-time channels, which had no entry at all', async () => {
    await openGuide('housing')
    expect(screen.getByText(/answers what they asked for/i)).toBeInTheDocument()
    expect(screen.getByText(/something they asked for is missing/i)).toBeInTheDocument()
    expect(screen.getByText(/not a valid target/i)).toBeInTheDocument()
  })

  it('names the three needs the hatch actually grades', async () => {
    // `resolveDragFit` filters `step_free` out of the asked set outright
    // (owner ruling 2026-08-31), so a guide promising four would send staff
    // looking for a mark that cannot appear.
    await openGuide('housing')
    expect(screen.getByText(/bathroom, power and fridge only/i)).toBeInTheDocument()
  })

  it('caps the amenity row at three, as the card does', async () => {
    await openGuide('housing')
    expect(screen.getByText(/at most three/i)).toBeInTheDocument()
  })

  it('claims no near-bathhouse dot, which the board does not draw', async () => {
    // A map mark (`BATHHOUSE_BLUE`, `LodgingMap`), and the board card carries a
    // bathroom amenity icon instead. Carrying it here would document a mark
    // that is not on the surface the guide is open over.
    await openGuide('housing')
    expect(screen.queryByText(/near bathhouse/i)).not.toBeInTheDocument()
  })

  it('says an adult-only card also counts the adult’s own earlier weekends', async () => {
    await openGuide('housing')
    expect(
      screen.getByText(
        /Adult Reg card also counts an adult's own earlier adult weekend or Adult Reg/
      )
    ).toBeInTheDocument()
  })

  it('carries none of the summer-only camper content', async () => {
    await openGuide('housing')
    expect(screen.queryByText(/friend group/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/grade ratio/i)).not.toBeInTheDocument()
  })
})
