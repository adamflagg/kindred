import type PocketBase from 'pocketbase'
import type { CamperHistory } from '../contexts/CamperHistoryContext'
import { isAtCampSession } from '../utils/sessionTypePredicates'

/** The one method the read uses, so tests can hand in a fake client. */
export type HistoryReadClient = Pick<PocketBase, 'collection'>

interface LastYearAssignment {
  id: string
  person: string
  year: number
  expand?: {
    session?: {
      name: string
      session_type: string
      start_date: string
      end_date: string
    }
    bunk?: { name: string }
  }
}

// Ids per read: 100 `person = "<15-char id>"` terms come to about 3,000
// characters, under PocketBase's 3,500-character filter limit.
const ID_CHUNK = 100

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += ID_CHUNK) {
    out.push(items.slice(i, i + ID_CHUNK))
  }
  return out
}

/**
 * Last year's at-camp bunk for each camper, or null (kindred#3198).
 *
 * Reads last year only, by id. Persons are year-scoped records, so a
 * last-year assignment points at the camper's last-year person row: those ids
 * are found first (by CampMinder id and year), then their assignments are read
 * by id, with no relation filter. The read this replaces took every prior
 * year through `person.cm_id` and kept last year's row alone.
 *
 * A camper with two bunked at-camp rows last year shows the first in
 * `-session,-bunk` order: the order the old read's plan returned them in
 * (it walked the (year, person, session, bunk) index backwards).
 */
export async function fetchLastYearHistory(
  client: HistoryReadClient,
  camperPersonIds: number[],
  currentYear: number
): Promise<Record<number, CamperHistory | null>> {
  const lastYear = currentYear - 1
  const historyRecord: Record<number, CamperHistory | null> = {}

  if (camperPersonIds.length === 0) {
    return historyRecord
  }

  // Initialize all campers with null
  camperPersonIds.forEach((id) => {
    historyRecord[id] = null
  })

  try {
    const uniqueIds = [...new Set(camperPersonIds)]
    const persons = (
      await Promise.all(
        chunks(uniqueIds).map((chunk) =>
          client.collection('persons').getFullList<{ id: string; cm_id: number }>({
            filter: `(${chunk.map((id) => `cm_id = ${id}`).join(' || ')}) && year = ${lastYear}`,
            fields: 'id,cm_id',
          })
        )
      )
    ).flat()
    const cmIdByPersonId = new Map(persons.map((p) => [p.id, p.cm_id]))
    if (cmIdByPersonId.size === 0) {
      return historyRecord
    }

    const assignments = (
      await Promise.all(
        chunks([...cmIdByPersonId.keys()]).map((chunk) =>
          client.collection('bunk_assignments').getFullList<LastYearAssignment>({
            filter: `(${chunk.map((id) => `person = "${id}"`).join(' || ')}) && year = ${lastYear}`,
            expand: 'session,bunk',
            sort: '-session,-bunk',
          })
        )
      )
    ).flat()

    for (const assignment of assignments) {
      const personCmId = cmIdByPersonId.get(assignment.person)
      const session = assignment.expand?.session

      // Only include at-camp session types (main, embedded, ag), with a bunk;
      // a camper's first such row wins.
      if (!personCmId || !session || !isAtCampSession(session)) {
        continue
      }
      if (historyRecord[personCmId] || !assignment.expand?.bunk?.name) {
        continue
      }
      historyRecord[personCmId] = {
        year: assignment.year,
        sessionName: session.name,
        sessionType: session.session_type,
        bunkName: assignment.expand.bunk.name,
        startDate: session.start_date,
        endDate: session.end_date,
      }
    }

    return historyRecord
  } catch (error) {
    console.error('Error batch fetching camper histories:', error)
    return historyRecord
  }
}
