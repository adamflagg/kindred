import type { ReactNode } from 'react'
import { Link } from 'react-router'

import {
  KIT_BTN2,
  KIT_LINK_SM,
  KIT_PILL,
  KIT_SEG,
  KIT_SEG_BUTTON,
  KIT_SEG_OFF,
  KIT_SEG_ON,
} from '../../../../kit/tokens'

import { ToolbarStatus } from '../../../../kit/Toolbar'
import { InSeasonTabRow } from '../SeasonTabRow'
import { useSeasonChrome } from '../seasonChrome'
import { HOLD_WORDS, frozenFact, receiptTitle } from './leadWords'

/*
 * Words: spec §6.2 B, plus three the spec leaves out and the mock's leadLine() supplies (rules-v3.html,
 * lines 906–913): "Rules v‹n›" for a fully approved draft, "Save or cancel the edit first." while a card is
 * edited, and "nothing in effect yet · approving puts v‹n› in effect" for a first draft. See "Spec, mock and code
 * disagreements", item 10.
 */
export type LeadState =
  | {
      kind: 'finance'
      show: 'draft' | 'approved'
      draftVersion: number
      approvedVersion: number | null
      /** The number a new version takes (the draft read's `next_version`); absent: the one after the draft. */
      nextVersion?: number | undefined
      hold: 'edit' | 'approve' | null
      draftHref: string
      approvedHref: string
    }
  | { kind: 'registrar'; version: number | null }
  | { kind: 'receipt'; words: string; version: number; backHref: string }
  | { kind: 'none' }

export function LeadLine({
  state,
  onAll,
  asking = false,
  children,
}: {
  state: LeadState
  onAll: (open: boolean) => void
  /** The discard question is open: it is on the bar beside Discard and Keep, and Open All / Close All step aside (mock P.discardAsk). */
  asking?: boolean
  children?: ReactNode
}) {
  const { done } = useSeasonChrome()
  // A done season says so to finance and the registrar both (spec §11.3).
  const doneSeason = done && <span className={KIT_PILL.muted}>Completed season</span>
  const held = state.kind === 'finance' && state.hold !== null
  const folds = asking ? null : (
    <span className={`${held ? '' : 'ml-auto'} flex shrink-0 gap-2`}>
      <button type="button" className={KIT_BTN2} onClick={() => onAll(true)}>
        Open All
      </button>
      <button type="button" className={KIT_BTN2} onClick={() => onAll(false)}>
        Close All
      </button>
    </span>
  )
  if (state.kind === 'finance') {
    const same = state.approvedVersion === state.draftVersion
    const draftWord = same
      ? `Rules v${String(state.draftVersion)}`
      : `Draft v${String(state.draftVersion)}`
    const inEffect =
      state.approvedVersion === null
        ? 'None in effect'
        : `v${String(state.approvedVersion)} in effect`
    const holdWords = state.hold === null ? null : HOLD_WORDS[state.hold]
    const seg = (on: boolean, text: string, href: string) =>
      state.hold !== null ? (
        <span
          title={holdWords ?? undefined}
          className={`${KIT_SEG_BUTTON} ${on ? KIT_SEG_ON : KIT_SEG_OFF}`}
        >
          {text}
        </span>
      ) : (
        <Link to={href} replace className={`${KIT_SEG_BUTTON} ${on ? KIT_SEG_ON : KIT_SEG_OFF}`}>
          {text}
        </Link>
      )
    const question =
      asking && state.approvedVersion !== null
        ? `Discard v${String(state.draftVersion)}? Changes since v${String(state.approvedVersion)} are lost.`
        : null
    // The version note is in the tab row beside Approve…, where it reads whole. On the bar it ran behind Discard Draft…
    // (owner 2026-12-23).
    const note = frozenFact(
      state.show,
      state.draftVersion,
      state.approvedVersion,
      state.nextVersion
    )
    const switcher = (
      <span data-testid="lead-switch" className={`${KIT_SEG} shrink-0`}>
        {seg(state.show === 'draft', draftWord, state.draftHref)}
        {seg(state.show === 'approved', inEffect, state.approvedHref)}
      </span>
    )
    const noteInTabRow = (
      <InSeasonTabRow>
        <ToolbarStatus>{note}</ToolbarStatus>
      </InSeasonTabRow>
    )
    // Why the page is held stays on the bar, which stays in view while the tab row scrolls away (owner 2026-12-24). The
    // bar has about 88px for it, so it reads on two short lines. When the chips' marks leave less, the folds wrap to a
    // second line that is not drawn: they step aside, as they do for the discard question.
    if (holdWords !== null)
      return (
        <div className="flex h-[26px] flex-wrap justify-end gap-2 overflow-clip whitespace-nowrap [overflow-clip-margin:3px]">
          <div className="flex items-center gap-2">
            {switcher}
            <span className="w-[84px] shrink-0 text-xs leading-[13px] whitespace-normal text-amber-700 dark:text-amber-400">
              {holdWords}
            </span>
            {noteInTabRow}
            {doneSeason}
            {children}
          </div>
          {folds}
        </div>
      )
    // A grid, not a flex row, so the controls stay packed to the right in every state, and the row's least width is its
    // controls alone: the discard question's column is minmax(0, …) and shrinks to nothing first. A flex row's least
    // width counted the sentence's full text, and its min-w-0 let the controls spill left over the chapter strips at
    // 1100px instead (owner 2026-10-14).
    const columns = question === null ? '' : 'grid-cols-[auto_minmax(0,max-content)]'
    return (
      <div
        className={`grid min-w-0 grid-flow-col ${columns} items-center justify-end gap-2 whitespace-nowrap`}
      >
        {switcher}
        {question === null ? noteInTabRow : <ToolbarStatus tone="warn">{question}</ToolbarStatus>}
        {doneSeason}
        {children}
        {folds}
      </div>
    )
  }
  if (state.kind === 'registrar') {
    const words =
      state.version === null
        ? 'No version prices the season yet: each section shows its newest approved copy.'
        : `The approved rules: v${String(state.version)}, in effect.`
    return (
      <div className="flex min-w-0 flex-nowrap items-center gap-2 whitespace-nowrap">
        <ToolbarStatus title={words}>{words}</ToolbarStatus>
        {doneSeason}
        {folds}
      </div>
    )
  }
  if (state.kind === 'receipt') {
    // Owner item 13: one line, the status and a small link; the old 16px link wrapped the whole bar.
    return (
      <div className="flex min-w-0 flex-nowrap items-center gap-2 whitespace-nowrap">
        <ToolbarStatus title={receiptTitle(state.version, state.words)}>
          {state.words}
        </ToolbarStatus>
        <Link
          to={state.backHref}
          className={`${KIT_LINK_SM} shrink-0`}
          title="Back to Season › Rules as it prices the season today"
        >
          Back to the rules in effect ›
        </Link>
        {folds}
      </div>
    )
  }
  // A season with no rules (spec §6.2 B, 2028): the switch with nothing to switch to; NoRulesYet follows it.
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span data-testid="lead-switch" className={KIT_SEG}>
        <span className={`${KIT_SEG_BUTTON} ${KIT_SEG_ON}`}>Rules draft</span>
        <span className={`${KIT_SEG_BUTTON} ${KIT_SEG_OFF}`}>None in effect</span>
      </span>
    </div>
  )
}
