import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react'
import { ChevronDown, ChevronUp, Search, User, ExternalLink, Quote } from 'lucide-react'
import type { PersonsResponse } from '../types/pocketbase-types'
import { ageText } from '../utils/displayAge'
import { formatGradeOrdinal } from '../utils/gradeUtils'
import { displayCampMinderAge } from '../utils/age'
import clsx from 'clsx'
import { useClickOutside } from '../hooks/useClickOutside'
import { useNightlyDeclines } from '../hooks/useNightlyDeclines'
import { useSessionCamperPersons } from '../hooks/useSessionCamperPersons'
import { matchesPersonName, nameWithNickname } from '../utils/nickname'
import { KIT_BTN, KIT_FIELD_GLYPH, KIT_FIELD_SEARCH, KIT_GLYPH_BTN } from '../kit/tokens'
import { StateLine } from '../kit/States'
import { inAllGenderCabin, requestTargetText } from './requestEditableHelpers'

interface EditableRequestTargetProps {
  requestType: string
  currentPersonId?: number | null
  agePreferenceTarget?: string
  /** Whose campers to pick from. */
  sessionId: number
  /** The session the request is filed in, when that is not `sessionId`: an all-gender camper's own. */
  filedSessionId?: number | undefined
  year: number
  requesterCmId: number
  onChange: (updates: { requestee_id?: number | null; age_preference_target?: string }) => void
  disabled?: boolean
  originalText?: string
  parseNotes?: string
  requestedPersonName?: string
  onViewCamper?: ((personCmId: number) => void) | undefined
  personMap?: Map<number, PersonsResponse> | undefined
  /** Written after the name, so it wraps with it. */
  grade?: number | undefined
  sessionName?: string | undefined // Session display name for the "Looking in session X for:" banner
}

interface Camper {
  id: string
  campminder_person_id: number
  first_name: string
  last_name: string
  preferred_name?: string
  age: number
  birthdate?: string
  grade: number
  gender: string
  session_cm_id: number
  /** The session's start — a prior year's age is read at it (utils/displayAge.ts). */
  session_start_date?: string
  all_gender: boolean
}

export default function EditableRequestTarget({
  requestType,
  currentPersonId,
  agePreferenceTarget,
  sessionId,
  filedSessionId,
  year,
  requesterCmId,
  onChange,
  disabled,
  originalText: _originalText,
  requestedPersonName,
  onViewCamper,
  personMap,
  sessionName,
  grade,
}: EditableRequestTargetProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [dropdownPosition, setDropdownPosition] = useState<{
    top?: number
    bottom?: number
    left: number
    direction: 'down' | 'up'
  }>({ left: 0, direction: 'down' })
  const dropdownRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  // Calculate dropdown position on open - use fixed positioning to escape overflow containers
  // Calculate dropdown position relative to trigger — shared by initial open and scroll/resize
  const calculatePosition = useCallback(() => {
    if (!triggerRef.current) return
    const triggerRect = triggerRef.current.getBoundingClientRect()
    const viewportHeight = window.innerHeight
    const dropdownHeight = 400 // Approximate max height of dropdown

    const spaceBelow = viewportHeight - triggerRect.bottom
    const spaceAbove = triggerRect.top

    if (spaceBelow < dropdownHeight && spaceAbove > spaceBelow) {
      setDropdownPosition({
        bottom: viewportHeight - triggerRect.top + 4,
        left: triggerRect.left,
        direction: 'up',
      })
    } else {
      setDropdownPosition({
        top: triggerRect.bottom + 4,
        left: triggerRect.left,
        direction: 'down',
      })
    }
  }, [])

  // Position on open
  useLayoutEffect(() => {
    if (isOpen) calculatePosition()
  }, [isOpen, calculatePosition])

  // Recalculate position on scroll (parent container may scroll) and resize
  useEffect(() => {
    if (!isOpen) return

    window.addEventListener('scroll', calculatePosition, true)
    window.addEventListener('resize', calculatePosition)

    return () => {
      window.removeEventListener('scroll', calculatePosition, true)
      window.removeEventListener('resize', calculatePosition)
    }
  }, [isOpen, calculatePosition])

  // Fetch session campers for person selection
  const {
    data: camperPersons = [],
    isLoading,
    isLoadingError,
    refetch,
  } = useSessionCamperPersons(sessionId, year, {
    enabled: requestType !== 'age_preference' && isOpen,
  })

  const nightlyDeclines = useNightlyDeclines({
    requesterId: requesterCmId,
    sessionId: filedSessionId ?? sessionId,
    year,
    enabled: requestType === 'bunk_with' && isOpen,
  })

  // Map PersonsResponse to local Camper shape
  const allCampers: Camper[] = useMemo(
    () =>
      camperPersons.map((person) => ({
        id: person.id,
        campminder_person_id: person.cm_id,
        first_name: person.first_name,
        last_name: person.last_name,
        preferred_name: person.preferred_name,
        age: person.age,
        birthdate: person.birthdate,
        grade: person.grade ?? 0,
        gender: person.gender || '',
        session_cm_id: sessionId,
        all_gender: inAllGenderCabin(person, sessionId),
        ...(person.session_start_date && { session_start_date: person.session_start_date }),
      })),
    [camperPersons, sessionId]
  )

  const targetText = requestTargetText(
    { requestType, requesteeId: currentPersonId, requestedPersonName, agePreferenceTarget },
    personMap
  )

  // Filter campers based on search and exclude requester
  const filteredCampers = useMemo(() => {
    let filtered = allCampers.filter((camper) => camper.campminder_person_id !== requesterCmId)

    if (searchQuery) {
      filtered = filtered.filter((camper) => matchesPersonName(camper, searchQuery))
    }

    // Sort by name
    return filtered
      .sort((a, b) => {
        const nameA = nameWithNickname(a)
        const nameB = nameWithNickname(b)
        return nameA.localeCompare(nameB)
      })
      .slice(0, 10) // Limit to 10 results for performance
  }, [allCampers, searchQuery, requesterCmId])

  // Close dropdown when clicking outside
  const handleClickOutside = useCallback(() => {
    setIsOpen(false)
    setSearchQuery('')
  }, [])
  useClickOutside(dropdownRef, handleClickOutside, isOpen)

  // Focus search input when opening
  useEffect(() => {
    if (isOpen && searchInputRef.current) {
      searchInputRef.current.focus()
    }
  }, [isOpen])

  const handlePersonSelect = (camperId: number) => {
    onChange({ requestee_id: camperId })
    setIsOpen(false)
    setSearchQuery('')
  }

  const handleAgePreferenceChange = (target: string) => {
    onChange({ age_preference_target: target })
    setIsOpen(false)
  }

  // Render based on request type
  if (requestType === 'age_preference') {
    // Age preference dropdown
    return (
      <div className="relative" ref={dropdownRef}>
        <button
          onClick={() => !disabled && setIsOpen(!isOpen)}
          className={clsx(
            'inline-flex items-center gap-1 rounded px-2 py-1 text-sm transition-colors',
            'hover:bg-muted hover:border-border border border-transparent',
            'w-full max-w-full',
            disabled && 'cursor-not-allowed opacity-50',
            !agePreferenceTarget && 'text-muted-foreground'
          )}
          disabled={disabled}
        >
          <ChevronDown className="h-3 w-3 flex-shrink-0" />
          <span>{targetText ?? 'Select preference'}</span>
        </button>

        {isOpen && (
          <div className="bg-popover border-border absolute z-[60] mt-1 w-40 rounded-md border shadow-lg">
            <div className="py-1">
              <button
                onClick={() => handleAgePreferenceChange('older')}
                className={clsx(
                  'hover:bg-muted w-full px-3 py-2 text-left text-sm transition-colors',
                  agePreferenceTarget === 'older' && 'bg-muted font-medium'
                )}
              >
                Prefers older
              </button>
              <button
                onClick={() => handleAgePreferenceChange('younger')}
                className={clsx(
                  'hover:bg-muted w-full px-3 py-2 text-left text-sm transition-colors',
                  agePreferenceTarget === 'younger' && 'bg-muted font-medium'
                )}
              >
                Prefers younger
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  // Person selection for bunk_with, not_bunk_with, prior_year_continuity
  // Determine if we can link to the target camper
  const canLinkToTarget = !!currentPersonId && currentPersonId > 0

  return (
    <div className="relative flex items-center gap-1" ref={dropdownRef}>
      <button
        ref={triggerRef}
        onClick={() => !disabled && setIsOpen(!isOpen)}
        className={clsx(
          'inline-flex items-center gap-1 rounded px-2 py-1 text-sm transition-colors',
          'hover:bg-muted hover:border-border border border-transparent',
          'max-w-full',
          disabled && 'cursor-not-allowed opacity-50',
          !currentPersonId && 'text-muted-foreground',
          requestType === 'not_bunk_with' &&
            'text-red-600 [text-shadow:0_0_8px_rgba(239,68,68,0.4)] dark:text-red-400'
        )}
        disabled={disabled}
      >
        {dropdownPosition.direction === 'up' && isOpen ? (
          <ChevronUp className="h-3 w-3 flex-shrink-0" />
        ) : (
          <ChevronDown className="h-3 w-3 flex-shrink-0" />
        )}
        <User className="h-3 w-3 flex-shrink-0" />
        <span className="min-w-0 text-left [overflow-wrap:anywhere]">
          {targetText ?? 'Select person'}
          {grade !== undefined && grade > 0 && (
            <>
              {' '}
              <span className="text-muted-foreground text-xs whitespace-nowrap">
                ({formatGradeOrdinal(grade)})
              </span>
            </>
          )}
        </span>
      </button>
      {/* View target camper in modal */}
      {canLinkToTarget && onViewCamper && currentPersonId && (
        <button
          onClick={(e) => {
            e.stopPropagation()
            onViewCamper(currentPersonId)
          }}
          className={KIT_GLYPH_BTN}
          title="View camper details"
        >
          <ExternalLink className="text-muted-foreground hover:text-primary h-3.5 w-3.5" />
        </button>
      )}

      {isOpen && (
        <div
          className="bg-popover text-popover-foreground border-border fixed z-[9999] w-80 rounded-md border shadow-lg"
          style={{
            top: dropdownPosition.top ?? undefined,
            bottom: dropdownPosition.bottom ?? undefined,
            left: Math.min(dropdownPosition.left, window.innerWidth - 340), // Keep on screen
            maxWidth: 'calc(100vw - 2rem)',
          }}
        >
          {/* Reference banner - shows the name we're looking for */}
          {requestedPersonName?.trim() && (
            <div className="bg-forest-50/60 dark:bg-forest-950/40 border-forest-200/50 dark:border-forest-800/50 border-b px-3 py-2">
              <div className="flex items-start gap-2">
                <Quote className="text-forest-600 dark:text-forest-400 mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                <div className="min-w-0 flex-1">
                  <span className="text-forest-700 dark:text-forest-300 text-xs font-medium">
                    {sessionName ? `Looking in ${sessionName} for:` : 'Looking for:'}
                  </span>
                  <p
                    className="text-forest-800 dark:text-forest-200 truncate text-sm italic"
                    title={requestedPersonName}
                  >
                    "{requestedPersonName}"
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Search input */}
          <div className="border-border border-b p-2">
            <div className="relative">
              <Search className={KIT_FIELD_GLYPH} />
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Search by name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`${KIT_FIELD_SEARCH} w-full`}
              />
            </div>
          </div>

          {/* A click saves, so this has to be said in the list. */}
          {filteredCampers.some((camper) => nightlyDeclines(camper.campminder_person_id)) && (
            <StateLine small className="border-border border-b px-3 py-2">
              The nightly sync declines a Bunk With when one camper is in an all-gender cabin and
              the other is not in the same one.
            </StateLine>
          )}

          {/* Camper list */}
          <div className="max-h-64 overflow-y-auto">
            {isLoading ? (
              <StateLine as="div" className="px-3 py-4 text-center">
                Loading campers...
              </StateLine>
            ) : isLoadingError ? (
              <div className="flex items-center justify-center gap-2 px-3 py-4">
                <StateLine as="span" tone="error">
                  Couldn't load campers.
                </StateLine>
                <button type="button" className={KIT_BTN} onClick={() => void refetch()}>
                  Try again
                </button>
              </div>
            ) : filteredCampers.length === 0 ? (
              <StateLine as="div" className="px-3 py-4 text-center">
                {searchQuery ? 'No campers match your search' : 'No campers found'}
              </StateLine>
            ) : (
              <div className="py-1">
                {filteredCampers.map((camper) => (
                  <button
                    key={camper.id}
                    onClick={() => handlePersonSelect(camper.campminder_person_id)}
                    className={clsx(
                      'hover:bg-muted w-full px-3 py-2 text-left text-sm transition-colors',
                      currentPersonId === camper.campminder_person_id && 'bg-muted'
                    )}
                  >
                    <div className="font-medium">{nameWithNickname(camper)}</div>
                    <div className="text-muted-foreground text-xs">
                      {ageText(
                        camper,
                        year,
                        camper.session_start_date,
                        (age) => `Age ${displayCampMinderAge(age)}`
                      )}
                      {camper.grade > 0 && ` • ${formatGradeOrdinal(camper.grade)}`}
                      {camper.all_gender && ' • All-gender'}
                    </div>
                    {nightlyDeclines(camper.campminder_person_id) && (
                      <div className="text-muted-foreground text-xs">
                        The nightly sync will decline this
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Clear selection option */}
          {!!currentPersonId && (
            <div className="border-border border-t py-1">
              <button
                onClick={() => onChange({ requestee_id: null })}
                className="text-muted-foreground hover:bg-muted w-full px-3 py-2 text-left text-sm transition-colors"
              >
                Clear selection
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
