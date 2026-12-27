import { Lock } from 'lucide-react'
import { Fragment, useEffect, useState } from 'react'

import { useAidSaveRulesSection } from '../../../hooks/camperships/useAidRulesWrites'
import { useOverlayEscape } from '../../../hooks/useOverlayEscape'
import { hasStatus } from '../../../services/camperships/aidApi'
import type { ApiAidRulesDraft } from '../../../types/api-types'
import { DefRef } from '../../../kit/DefinitionNotes'
import { formatMoney, toCents } from '../../../kit/money'
import { EditorActions, EditorField, EditorForm, EditorGrid } from '../../../kit/EditorLayout'
import {
  KIT_AMBER_NOTE,
  KIT_BTN,
  KIT_BTN2,
  KIT_FGRID_LABEL,
  KIT_FIELD,
  KIT_OK_INK,
  KIT_SMALL,
} from '../../../kit/tokens'
import { savePrecondition } from './rules/precondition'
import { useSeasonChrome } from './seasonChrome'
import { planContent, planIssues, splitFigures, type PlanPool, type TypedPlan } from './planModel'
import { KIT_FIELD_LOOKS, KIT_FIELD_MARKS } from '../../../kit/fieldLooks'

/** The Program split as ONE line: each pool's share and its dollars, a divider between pools. It wraps when the card is
 *  narrow, so no pool's dollars are ever cut off (owner 2026-12-21). */
const SPLIT_FIELD = 'flex min-h-[30px] flex-wrap items-center gap-y-1 text-[13px]'
const POOL = 'inline-flex items-center gap-1 whitespace-nowrap'

const CONFLICT =
  'Someone else changed the rules draft. Nothing was saved: Cancel, then Edit Plan… again to see their change.'
/** The refused save named an older version, and the budget in the new one is as it was opened: saving again works. */
const SAVE_AGAIN =
  'Not saved yet: someone else changed another section first. Your typing is kept: press Save again.'
const LOCKED =
  'Locked: the first approved budget total stands all season. The program shares still edit.'

/** The locked Total, drawn like every other figure ($1,111,000); read-only, so nothing parses back. */
function lockedTotalText(raw: string): string {
  const n = Number(raw)
  return raw.trim() === '' || !Number.isFinite(n) ? raw : formatMoney(n)
}

/**
 * Edit Plan… (spec §5.2 B): the budget's total and program split, a page-level panel under the Budget heading (final design, §24). Every card previews the
 * typed plan; Save writes the rules draft's budget section (prices nothing until approved). Finance, live only.
 */
export function EditPlan({
  draft,
  pools,
  opened,
  typed,
  shareNote,
  inEffectTotal,
  budgetMoved = false,
  onType,
  onClose,
}: {
  /** The draft as it was when the editor opened, so a save is refused once anyone has changed the budget since; its
   *  version and the Total's lock are the live ones. */
  draft: ApiAidRulesDraft
  pools: readonly PlanPool[]
  opened: TypedPlan
  typed: TypedPlan
  shareNote: number | null
  /** The budget total in effect (the version posted rounds read), when the rules have one. */
  inEffectTotal: number | null
  /** Someone else changed the budget itself since the editor opened: this typing can't be saved over theirs. */
  budgetMoved?: boolean
  onType: (plan: TypedPlan) => void
  onClose: () => void
}) {
  const save = useAidSaveRulesSection()
  const { setEditing } = useSeasonChrome()
  // Approve… waits while the plan is open: it would approve the draft without the typing under it.
  useEffect(() => {
    setEditing(true)
    return () => setEditing(false)
  }, [setEditing])
  const [error, setError] = useState<string | null>(null)
  // The version a refused save named. The words come from the draft the write's own refetch then reads.
  const [refusedVersion, setRefusedVersion] = useState<number | null>(null)
  useOverlayEscape(true, () => {
    if (!save.isPending) onClose()
  })
  const keys = pools.map((p) => p.key)
  // Seeded from the draft, so "No change yet" would contradict a total in effect that differs: say which is which.
  const draftDiffers =
    inEffectTotal !== null && toCents(Number(opened.total)) !== toCents(inEffectTotal)
  const issues = planIssues(typed, opened, keys).map((issue) =>
    issue === 'No change yet' && draftDiffers
      ? `Draft v${String(draft.version)} · in effect ${formatMoney(inEffectTotal)}`
      : issue
  )
  const split = splitFigures(typed, keys)
  // Owner 10-08: the first approved budget (or a posted round, 10-06 (b)) locks the TOTAL only; the shares stay editable all season. The server's flag, not
  // the section's state: a shares save lifts the section's lock in the version it writes, and the total stays locked.
  const totalLocked = draft.budget_total_locked === true
  const onSave = () => {
    setError(null)
    setRefusedVersion(null)
    let fingerprint: string
    try {
      fingerprint = savePrecondition(draft, 'budget').expected_fingerprint
    } catch {
      setError("Couldn't send this save: reload the rules and try again.")
      return
    }
    save.mutate(
      {
        section: 'budget',
        body: {
          base_version: draft.version,
          content: planContent(typed, pools),
          expected_fingerprint: fingerprint,
        },
      },
      {
        onSuccess: () => {
          // No "Saved to the rules draft" line to dismiss (owner 10-08): the Rules switch names the draft.
          onClose()
        },
        onError: (caught) => {
          if (hasStatus(caught, 409)) setRefusedVersion(draft.version)
          else setError(caught.message)
        },
      }
    )
  }
  const conflict =
    refusedVersion === null
      ? null
      : !budgetMoved && draft.version !== refusedVersion
        ? SAVE_AGAIN
        : CONFLICT
  const reason = [...issues, conflict, error].filter((words) => words !== null).join(' · ')
  return (
    <EditorForm
      title="Edit Plan · the rules draft's budget section"
      heading="phead"
      actions={
        <EditorActions>
          <button
            type="button"
            className={KIT_BTN}
            disabled={issues.length > 0 || save.isPending}
            onClick={onSave}
          >
            {save.isPending ? 'Saving…' : 'Save to Rules Draft'}
          </button>
          <button type="button" className={KIT_BTN2} disabled={save.isPending} onClick={onClose}>
            Cancel
          </button>
          <span className={KIT_SMALL}>Esc cancels</span>
          {reason !== '' && (
            <span className={`${KIT_AMBER_NOTE} min-w-0 truncate`} title={reason}>
              {reason}
            </span>
          )}
          <span className={`${KIT_SMALL} ml-auto min-w-0 truncate`}>
            saving prices nothing until it&apos;s approved
          </span>
        </EditorActions>
      }
    >
      <EditorGrid columns={2}>
        <EditorField label="Total">
          <span className="inline-flex items-center gap-1.5">
            {totalLocked ? null : '$'}
            <input
              aria-label="Total"
              readOnly={totalLocked}
              className={`${KIT_FIELD} w-[130px] text-right tabular-nums ${KIT_FIELD_MARKS.readOnly}`}
              value={totalLocked ? lockedTotalText(typed.total) : typed.total}
              onChange={(event) => onType({ ...typed, total: event.target.value })}
            />
            {totalLocked && (
              <Lock
                aria-label="Total locked"
                className="size-3.5 text-stone-500 dark:text-stone-400"
              />
            )}
            {totalLocked && <span className={KIT_SMALL}>{LOCKED}</span>}
          </span>
        </EditorField>
        <EditorField label={<>Program split{shareNote !== null && <DefRef n={shareNote} />}</>}>
          <span data-testid="aid-split-field" className={SPLIT_FIELD}>
            {pools.map((pool, i) => (
              <Fragment key={pool.key}>
                {i > 0 && (
                  <span data-testid="aid-split-divider" className="bg-border mx-3.5 h-4 w-px" />
                )}
                <span data-testid={`aid-split-${pool.key}`} className={POOL}>
                  <span className={KIT_FGRID_LABEL}>{pool.label}</span>
                  <input
                    aria-label={pool.label}
                    className={`${KIT_FIELD_LOOKS.splitUnderline} w-[46px]`}
                    value={typed.shares[pool.key] ?? ''}
                    onChange={(event) =>
                      onType({
                        ...typed,
                        shares: { ...typed.shares, [pool.key]: event.target.value },
                      })
                    }
                  />
                  <span className="text-muted-foreground">%</span>
                  <b className="min-w-[66px] text-right font-semibold tabular-nums">
                    {split.amounts[pool.key]}
                  </b>
                </span>
              </Fragment>
            ))}
            {split.whole && (
              <span
                className={`${KIT_OK_INK} ml-3.5 text-[12.5px] font-semibold whitespace-nowrap`}
              >
                ✓ adds up to 100%
              </span>
            )}
          </span>
        </EditorField>
      </EditorGrid>
    </EditorForm>
  )
}
