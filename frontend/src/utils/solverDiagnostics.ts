import type {
  BrokenStaffSeparationRaw,
  CamperWithoutFamilyRequestRaw,
  ParentNbwYieldRaw,
  SolverDiagnostics,
} from '../services/solver'
import type {
  BrokenKeepApart,
  CamperInCabin,
  ResolvedParentSeparationYield,
} from '../components/SolverProgressModal'
import type { Camper } from '../types/app-types'

type NamedCamper = Pick<Camper, 'person_cm_id' | 'first_name' | 'last_name'>

/** First and full name of a camper on the board, or the camper's number when the board has not loaded them. */
function namesOn(board: readonly NamedCamper[]) {
  const byId = new Map(board.map((c) => [c.person_cm_id, c]))
  const full = (cm: number) => {
    const camper = byId.get(cm)
    return [camper?.first_name, camper?.last_name].filter(Boolean).join(' ') || `Camper ${cm}`
  }
  // `||`: a missing first name is stored as '' (see `resolveCamperName`).
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  return { full, first: (cm: number) => byId.get(cm)?.first_name || full(cm) }
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

/** The keep-aparts a run did not keep, by name and in cabin order. */
export function nameBrokenKeepAparts(
  raw: readonly BrokenStaffSeparationRaw[] = [],
  board: readonly NamedCamper[]
): BrokenKeepApart[] {
  const { full, first } = namesOn(board)
  return raw
    .map((pair): BrokenKeepApart => ({
      names: [full(pair.subject_cm), full(pair.target_cm)],
      cabin: pair.bunk_name,
      ...(pair.asked_by_family && { askedByFamily: true }),
      ...(pair.protected_camper_cm !== null && {
        gaveWayFor: (first(pair.subject_cm) === first(pair.target_cm) ? full : first)(
          pair.protected_camper_cm
        ),
      }),
    }))
    .sort((a, b) => byName(a.cabin, b.cabin) || byName(a.names[0], b.names[0]))
}

/** Campers by name, in cabin order. */
export function nameCampersInCabins(
  raw: readonly CamperWithoutFamilyRequestRaw[] = [],
  board: readonly NamedCamper[]
): CamperInCabin[] {
  const { full } = namesOn(board)
  return raw
    .map(({ person_cm, bunk_name }) => ({ name: full(person_cm), cabin: bunk_name }))
    .sort((a, b) => byName(a.cabin, b.cabin) || byName(a.name, b.name))
}

/** #1638 — resolve raw parent-NBW yields (cm_ids) to display names via the session roster. */
export function resolveYields(
  raw: ParentNbwYieldRaw[] | undefined,
  nameById: Map<number, string>
): ResolvedParentSeparationYield[] {
  if (!raw) return []
  const nameOf = (cm: number) => nameById.get(cm) ?? String(cm)
  return raw.map((y) => ({
    subjectName: nameOf(y.subject_cm),
    targetName: nameOf(y.target_cm),
    protectedCamperName: nameOf(y.protected_camper_cm),
  }))
}

/**
 * #1638 — does this diagnostics payload have anything worth opening the modal for?
 *
 * Returns a plain boolean, NOT a type predicate, and the distinction is load
 * bearing. `d is SolverDiagnostics` is unsound in its FALSE branch: a payload
 * that is present but wholly empty -- all three fields null, which
 * `solverDiagnostics.test.ts` pins as a real case -- returns false, so the
 * else branch would narrow `d` to `undefined` and let a caller reason about a
 * value that exists. The caller gets the narrowing it needs for free from a
 * truthiness conjunct (`result.diagnostics && hasReviewableDiagnostics(...)`),
 * which is what saves it from the `?? null` that would silently gate the
 * dialog off (kindred#2541) without buying the unsound half.
 */
export function hasReviewableDiagnostics(d: SolverDiagnostics | undefined): boolean {
  if (!d) return false
  return (
    Boolean(d.infeasibilityCause) ||
    (d.localization?.campers.length ?? 0) > 0 ||
    (d.impossibilityReport?.flat.length ?? 0) > 0
  )
}
