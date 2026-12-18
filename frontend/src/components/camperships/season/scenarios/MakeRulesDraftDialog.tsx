import { Checkbox } from '../../../../kit/Checkbox'
import { useState } from 'react'
import { Link } from 'react-router'

import {
  useAidMakeRulesDraft,
  useAidPromotionPreview,
} from '../../../../hooks/camperships/useAidPromotion'
import { useAidAsOf } from '../../../../hooks/camperships/useAidAsOf'
import { useYear } from '../../../../hooks/useCurrentYear'
import { hasStatus } from '../../../../services/camperships/aidApi'
import { Modal } from '../../../../kit/Modal'
import { aidHref } from '../../view/asOf'
import { EditorActions, EditorField, EditorGrid } from '../../../../kit/EditorLayout'
import {
  KIT_AMBER_NOTE,
  KIT_BODY,
  KIT_BTN,
  KIT_BTN2,
  KIT_LINK,
  KIT_SMALL,
} from '../../../../kit/tokens'
import { PILL } from '../../../../kit/kitStyles'
import { SECTION_TITLES, changeWords, type RulesVocabulary } from '../rules/rulesModel'
import { settingWords } from './compareModel'
import { allConfirmed, standingAcks, warningWords } from './promotionModel'

/**
 * "Make A1 the Rules Draft…" (spec §7.5; D39; rules.html A): lists each section the option changes,
 * old → new, and warns where it replaces someone's unapproved edit or undoes a later approval; each
 * such section is confirmed by a tick. The changed sections then go to approval on the Rules tab. If
 * the rules draft moved under the preview (G6's 409, or a re-edit), nothing is written: the preview
 * refreshes, and a tick whose warning changed no longer counts (Decision 21).
 */
export function MakeRulesDraftDialog({
  code,
  names,
  sourceNames = names,
  onClose,
}: {
  code: string | null
  /** The rules vocabulary, so a table or class key reads as the program's or pool's label it shares. */
  names: RulesVocabulary
  /** The same vocabulary from the option's source document: it names what the draft has since removed. */
  sourceNames?: RulesVocabulary | undefined
  onClose: () => void
}) {
  const year = useYear()
  const asOf = useAidAsOf()
  const preview = useAidPromotionPreview(code)
  const promote = useAidMakeRulesDraft()
  const [acks, setAcks] = useState<ReadonlyMap<string, string>>(() => new Map())
  // A refusal (4xx, in the server's words) wrote nothing; any other failure may have.
  const [failure, setFailure] = useState<{
    readonly kind: 'refused' | 'unknown'
    readonly message: string
  } | null>(null)
  const [done, setDone] = useState<number | null>(null)
  // A failed refresh keeps the last list in react-query, but it is no longer the draft as it is: show the failure
  // instead, and never let the button send that list's version.
  const lookFailed = preview.error != null
  const data = lookFailed ? undefined : preview.data
  // Source first, draft second: the draft's labels win for additions and updates; the source names removals.
  const labels: RulesVocabulary = {
    pools: { ...sourceNames.pools, ...names.pools },
    programs: { ...sourceNames.programs, ...names.programs },
    decisionTypes: { ...sourceNames.decisionTypes, ...names.decisionTypes },
    criteria: { ...sourceNames.criteria, ...names.criteria },
    sessions: names.sessions ?? sourceNames.sessions,
  }
  const rulesHref = aidHref('/aid/season/rules', { year, asOf })
  const close = () => {
    // A running write can't be walked away from: a reset would drop its answer (the write still lands).
    if (promote.isPending) return
    setAcks(new Map())
    setFailure(null)
    setDone(null)
    promote.reset()
    onClose()
  }

  const unknownNote = (message: string) => (
    <p className={KIT_AMBER_NOTE} data-testid="promotion-unknown">
      {`${message} Couldn't tell whether it was saved: look at the rules draft before trying again. `}
      <Link to={rulesHref} className="underline">
        Rules ›
      </Link>
    </p>
  )

  const confirm = () => {
    if (code === null || data === undefined) return
    setFailure(null)
    promote.mutate(
      { code, body: { base_version: data.base_version, acknowledged: standingAcks(data, acks) } },
      {
        onSuccess: (draft) => setDone(draft.version),
        onError: (caught) => {
          const message = caught.message.replace(/\.?$/, '.')
          setFailure({
            kind:
              hasStatus(caught, 404) || hasStatus(caught, 409) || hasStatus(caught, 422)
                ? 'refused'
                : 'unknown',
            message,
          })
        },
      }
    )
  }

  return (
    <Modal
      isOpen={code !== null}
      onClose={close}
      closeDisabled={promote.isPending}
      title={`Make ${code ?? ''} the rules draft`}
      size="xl"
      footer={
        done === null ? (
          <EditorActions
            {...(data !== undefined && !allConfirmed(data, acks)
              ? { reason: 'Check each warning to go on' }
              : {})}
          >
            <button
              type="button"
              className={KIT_BTN}
              disabled={
                data === undefined ||
                promote.isPending ||
                !allConfirmed(data, acks) ||
                data.sections.length === 0
              }
              onClick={confirm}
            >
              {promote.isPending ? 'Making It the Rules Draft…' : 'Make It the Rules Draft'}
            </button>
            <button type="button" className={KIT_BTN2} disabled={promote.isPending} onClick={close}>
              Cancel
            </button>
          </EditorActions>
        ) : (
          <EditorActions>
            <button type="button" className={KIT_BTN} onClick={close}>
              Done
            </button>
          </EditorActions>
        )
      }
    >
      {done !== null ? (
        <p className={KIT_BODY} data-testid="promotion-done">
          {`${code ?? ''}'s changes are in the rules draft, v${String(done)}. Each changed section now needs approval: `}
          <Link to={rulesHref} className={KIT_LINK}>
            Rules ›
          </Link>
          , or Approve… on the tab bar.
        </p>
      ) : preview.isLoading ? (
        <p className={KIT_SMALL}>Looking at the changes…</p>
      ) : data === undefined ? (
        <div className={`${KIT_BODY} space-y-3`}>
          <p className={KIT_AMBER_NOTE}>
            {preview.error == null
              ? "Couldn't look at the changes."
              : `Couldn't look at the changes: ${preview.error.message.replace(/\.?$/, '.')}`}
          </p>
          {/* A write's outcome outlives the list: a failed refresh after it must not hide what happened. */}
          {failure?.kind === 'refused' && (
            <p className={KIT_AMBER_NOTE} data-testid="promotion-refused">
              {`${failure.message} Nothing was changed.`}
            </p>
          )}
          {failure?.kind === 'unknown' && unknownNote(failure.message)}
        </div>
      ) : (
        <div className={`${KIT_BODY} space-y-3`} data-testid="promotion-preview">
          <p>{`These settings from ${data.code} go into the rules draft. Each changed section then needs approval.`}</p>
          {data.sections.length === 0 && (
            <p className={KIT_SMALL}>
              Nothing to change: what this option changed is already in the rules draft.
            </p>
          )}
          {data.sections.length > 0 && (
            <EditorGrid columns={2}>
              {data.sections.map((section) => {
                const warning = warningWords(section)
                const token = section.warning?.token ?? ''
                return (
                  <EditorField
                    key={section.section}
                    label={
                      <span className="flex flex-col items-start gap-1 whitespace-normal">
                        <span className="text-foreground font-medium">
                          {SECTION_TITLES[section.section]}
                        </span>
                        <span className={PILL.amber}>becomes Draft</span>
                      </span>
                    }
                  >
                    <div className="space-y-1" data-promotion-section={section.section}>
                      <ul className={KIT_SMALL}>
                        {section.changes.map((change) => (
                          <li key={change.path.join('.')}>
                            {changeWords(
                              change,
                              { ...labels, section: section.section },
                              settingWords
                            )}
                          </li>
                        ))}
                      </ul>
                      {warning !== null && (
                        <label className={`${KIT_AMBER_NOTE} flex items-center gap-1.5`}>
                          <Checkbox
                            look="accent13"
                            className="m-0"
                            checked={acks.get(section.section) === token}
                            onChange={(event) =>
                              setAcks((previous) => {
                                const next = new Map(previous)
                                if (event.target.checked) next.set(section.section, token)
                                else next.delete(section.section)
                                return next
                              })
                            }
                          />
                          {`${warning} Replace it.`}
                        </label>
                      )}
                    </div>
                  </EditorField>
                )
              })}
            </EditorGrid>
          )}
          {data.unchanged.length > 0 && (
            <p
              className={KIT_SMALL}
            >{`Unchanged: the other ${String(data.unchanged.length)} sections.`}</p>
          )}
          {data.fixed_kept !== undefined && data.fixed_kept > 0 && (
            <p
              className={KIT_SMALL}
            >{`${String(data.fixed_kept)} fixed setting${data.fixed_kept === 1 ? '' : 's'} stay as the rules draft has them`}</p>
          )}
          {failure?.kind === 'refused' && (
            <p className={KIT_AMBER_NOTE} data-testid="promotion-refused">
              {`${failure.message} Nothing was changed. The list above is the rules draft as it is now: look again, then confirm.`}
            </p>
          )}
          {failure?.kind === 'unknown' && unknownNote(failure.message)}
        </div>
      )}
    </Modal>
  )
}
