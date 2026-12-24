/**
 * A family's allergy and diet answers, in a section of their own in the side panel (kindred#2578).
 * Closed to start with (owner's ruling of 2026-12-23): they decide nothing about a cabin, so they are
 * there to look up, not to read past. No section for a family that answered No, or was never asked.
 *
 * THE READ IS THE PANEL'S OWN. Whether there is anything to open is itself one of the gated answers:
 * the roster carries no such flag, on purpose (kindred#1889), so this cannot wait for the click. It
 * watches the `useHouseholdMedical` query `HousingNeedDetails` already makes for the open family, so
 * it adds no request, opening it adds none, and the answers leave the cache with the panel.
 *
 * A FAILED READ HAS A HEADING TOO, "Couldn't load": no section means the family has nothing here, and
 * Housing needs' own error line is out of sight when staff have shut that section.
 */
import { AlertTriangle, Utensils, type LucideIcon } from 'lucide-react'

import { Permission } from '../../constants/permissions'
import { usePermissions } from '../../hooks/usePermissions'
import { useHouseholdMedical } from '../../hooks/useWeekendRoster'
import { StateLine } from '../../kit/States'
import type { HouseholdMedical } from '../../types/lodging'
import { PanelFold } from './PanelFold'

interface Answer {
  label: string
  Icon: LucideIcon
  /** The family's own words, or what to say of a Yes with none. */
  words: string
}

/** The kinds the family answered Yes to, or wrote about whatever they answered. */
function allergyAndDietAnswers(medical: HouseholdMedical | undefined): Answer[] {
  return [
    {
      label: 'Allergies',
      Icon: AlertTriangle,
      gate: medical?.allergy_gate,
      text: medical?.allergy_info,
    },
    { label: 'Diet', Icon: Utensils, gate: medical?.dietary_gate, text: medical?.dietary_info },
  ].flatMap(({ label, Icon, gate, text }) => {
    const wrote = (text ?? '').trim()
    if (gate !== 'yes' && wrote === '') return []
    return [{ label, Icon, words: wrote === '' ? "Yes, but they didn't say what" : wrote }]
  })
}

export function AllergiesAndDiet({ householdCmId, year }: { householdCmId: number; year: number }) {
  const { hasPermission } = usePermissions()
  const mayRead = hasPermission(Permission.BUNKING_MANAGE)
  const { data, error } = useHouseholdMedical(year, householdCmId, mayRead)
  if (!mayRead) return null
  const answers = allergyAndDietAnswers(data)
  const failed = data === undefined && error !== null
  if (answers.length === 0 && !failed) return null
  const only = answers.length === 1 ? answers[0] : undefined

  return (
    <PanelFold
      // Another family's section starts closed too, unlike the sections staff leave open or shut.
      key={householdCmId}
      title="Allergies and diet"
      icon={Utensils}
      tone="stone"
      note={failed ? "Couldn't load" : only && `${only.label} only`}
      startsOpen={false}
    >
      {failed ? (
        <StateLine tone="red600SmPaired">{error.message}</StateLine>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {answers.map(({ label, Icon, words }) => (
            <li key={label} className="flex flex-col gap-1">
              <div className="flex items-center gap-2 text-sm">
                <Icon className="text-muted-foreground h-4 w-4 flex-shrink-0" />
                <span className="text-foreground font-semibold">{label}</span>
              </div>
              <p className="text-foreground/85 pl-6 text-sm whitespace-pre-wrap">{words}</p>
            </li>
          ))}
        </ul>
      )}
    </PanelFold>
  )
}
