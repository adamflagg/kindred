import { BUTTON_LOOK } from '../../../kit/buttonLooks'
import type { ApiAidHouseholdPage, ApiAidIncome } from '../../../types/api-types'
import { disagreeWords, formChoices, formHint, type FormChoice } from './formsModel'
import { HH_AMBER_NOTE, HH_NOTE } from '../../../kit/kitStyles'
import { HH_FORMS_DONE, HH_FORMS_STRIP, HH_FORMS_STRIP_ROW } from './householdStyles'
import type { FormsControl, Outcome } from './useFormsControl'
import { KIT_FIELD_LOOKS } from '../../../kit/fieldLooks'
import { KIT_CAPTION_LOOKS } from '../../../kit/captionLooks'

function OutcomeLines({ outcome }: { outcome: Outcome }) {
  return (
    <div className={outcome.refused ? HH_AMBER_NOTE : HH_FORMS_DONE}>
      {outcome.words.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  )
}

function FormButtons({
  income,
  choices,
  control,
}: {
  income: ApiAidIncome
  choices: readonly FormChoice[]
  control: FormsControl
}) {
  // Owner ruling 10-05: a form is used only for the answers that disagree, and the words say so.
  const hint = formHint(income)
  return (
    <>
      {choices.map((choice) => (
        <button
          key={choice.personCmId}
          type="button"
          className={BUTTON_LOOK.hhButton}
          disabled={control.busy}
          onClick={() => control.send(income, choice)}
        >
          {`Use ${choice.name}'s Form`}
        </button>
      ))}
      {hint !== null && choices.length > 0 && <span className={HH_NOTE}>{hint}</span>}
    </>
  )
}

/**
 * The strip above a household's disagreeing answers: "4 answers disagree between Emma's form and
 * Noah's form.", an optional reason, and one "Use X's Form" per form. It is the one place a form is
 * chosen for all its disagreeing answers at once (the hold banner names the figures and links here,
 * owner feedback on #3387); the Correct… row's picks choose one answer at a time. Shown only while a conflict
 * flag is open; what the last Use X's Form did stays under it once the conflict is gone.
 */
export function UseFormStrip({
  page,
  income,
  control,
}: {
  page: ApiAidHouseholdPage
  income: ApiAidIncome
  control: FormsControl
}) {
  const choices = formChoices(page, income)
  const words = disagreeWords(page, income)
  const outcome = control.outcomeOf(income.household_cm_id)
  if (choices.length === 0) {
    return outcome === null ? null : (
      <div className="mb-2">
        <OutcomeLines outcome={outcome} />
      </div>
    )
  }
  const id = income.household_cm_id
  return (
    <div data-testid="forms-strip" className={HH_FORMS_STRIP}>
      {words !== null && (
        <p>
          <b>{words.count}</b>
          {words.rest}
        </p>
      )}
      <div className={HH_FORMS_STRIP_ROW}>
        <label className={KIT_CAPTION_LOOKS.reason}>
          Reason (optional)
          <input
            type="text"
            value={control.reasonOf(id)}
            maxLength={2000}
            onChange={(event) => control.setReason(id, event.target.value)}
            className={`${KIT_FIELD_LOOKS.reason} w-[240px] max-w-full`}
          />
        </label>
        <FormButtons income={income} choices={choices} control={control} />
      </div>
      {outcome !== null && (
        <div className="mt-1.5">
          <OutcomeLines outcome={outcome} />
        </div>
      )}
    </div>
  )
}
