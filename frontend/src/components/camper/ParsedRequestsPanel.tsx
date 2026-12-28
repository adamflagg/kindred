/**
 * Panel showing parsed bunk requests with expandable details
 */
import { formatDateLook } from '../../kit/dateFormats'
import { useState } from 'react'
import { Users, ChevronDown, ChevronRight, Hash, Zap, Bug } from 'lucide-react'
import type { EnhancedBunkRequest } from '../../hooks/camper/useAllBunkRequests'
import { formatSourceField } from '../../utils/formatSourceField'
import { Chip } from '../../kit/Chip'
import type { ChipTone } from '../../kit/chipLooks'
import { sourceFieldTone } from '../../utils/sourceFieldColors'
import FirstPickBadge from './FirstPickBadge'
import { KeyValueRow } from '../../kit/KeyValue'
import { Card, PanelFold } from '../../kit/CardSurface'
import { EmptyPanel } from '../../kit/States'

interface ParsedRequestsPanelProps {
  requests: EnhancedBunkRequest[]
}

export function ParsedRequestsPanel({ requests }: ParsedRequestsPanelProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const [expandedRequests, setExpandedRequests] = useState<Set<string>>(new Set())

  const toggleRequestExpanded = (id: string) => {
    setExpandedRequests((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  return (
    <Card surface="panel" className="overflow-hidden">
      <PanelFold
        tone="muted"
        chip={{ tint: 'purple', icon: Bug }}
        title="Parsed Bunk Requests"
        sub={
          <>
            {requests.length} request{requests.length !== 1 ? 's' : ''} — Admin debug view
          </>
        }
        open={isExpanded}
        onToggle={() => setIsExpanded(!isExpanded)}
      />

      {isExpanded && (
        <div className="p-6">
          {requests.length > 0 ? (
            <div className="space-y-3">
              {requests.map((request) => (
                <RequestCard
                  key={request.id}
                  request={request}
                  isExpanded={expandedRequests.has(request.id)}
                  onToggle={() => toggleRequestExpanded(request.id)}
                />
              ))}
            </div>
          ) : (
            <EmptyPanel frame={false} icon={Users} title="No parsed bunk requests found" />
          )}
        </div>
      )}
    </Card>
  )
}

/** A request for a camper that nobody was matched to, or whose camper staff cleared. */
const isUnresolved = (request: EnhancedBunkRequest) =>
  request.request_type !== 'age_preference' && (request.requestee_id ?? 0) <= 0

/** The matched camper, or the name the family typed when nobody was matched. */
const nameAsked = (request: EnhancedBunkRequest) =>
  [request.requestedPersonName, isUnresolved(request) ? request.requested_person_name : null].find(
    Boolean
  )

interface RequestCardProps {
  request: EnhancedBunkRequest
  isExpanded: boolean
  onToggle: () => void
}

function RequestCard({ request, isExpanded, onToggle }: RequestCardProps) {
  // Check direct source_field first, then ai_reasoning.csv_source_field
  const sourceField = request.source_field ?? request.ai_reasoning?.csv_source_field

  const borderColor =
    request.request_type === 'bunk_with'
      ? 'border-l-green-500'
      : request.request_type === 'not_bunk_with'
        ? 'border-l-red-500'
        : 'border-l-blue-500'

  const bgColor =
    request.request_type === 'bunk_with'
      ? 'bg-green-100 dark:bg-green-900/30'
      : request.request_type === 'not_bunk_with'
        ? 'bg-red-100 dark:bg-red-900/30'
        : 'bg-blue-100 dark:bg-blue-900/30'

  const textColor =
    request.request_type === 'bunk_with'
      ? 'text-green-600 dark:text-green-400'
      : request.request_type === 'not_bunk_with'
        ? 'text-red-600 dark:text-red-400'
        : 'text-blue-600 dark:text-blue-400'

  const typeLabel =
    request.request_type === 'bunk_with'
      ? 'Bunk With'
      : request.request_type === 'not_bunk_with'
        ? 'Not Bunk With'
        : 'Age Preference'

  const isAge = request.request_type === 'age_preference'
  const direction = request.age_preference_target
  const target = isAge ? direction && `${direction} campers` : nameAsked(request)

  const typeIcon =
    request.request_type === 'bunk_with'
      ? '+'
      : request.request_type === 'not_bunk_with'
        ? '−'
        : '↕'

  return (
    <div
      className={`border-border bg-muted/10 overflow-hidden rounded-xl border border-l-4 ${borderColor}`}
    >
      {/* Request Summary - Always visible */}
      <button
        onClick={onToggle}
        className="hover:bg-muted/30 flex w-full items-center gap-3 px-4 py-3 text-left transition-colors"
      >
        {/* Type icon */}
        <div
          className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg ${bgColor}`}
        >
          <span className={`text-lg font-bold ${textColor}`}>{typeIcon}</span>
        </div>

        {/* Main content */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-foreground font-medium">{typeLabel}</span>
            {target && (
              <span className="text-muted-foreground">
                → <span className="text-foreground font-medium">{target}</span>
              </span>
            )}
            {isAge && !direction && (
              <span className="text-muted-foreground">Older or younger not chosen</span>
            )}
            {isUnresolved(request) && (
              <Chip shape="pill" tone="amber">
                Unresolved
              </Chip>
            )}
          </div>
          <div className="text-muted-foreground mt-1 flex items-center gap-3 text-xs">
            <FirstPickBadge isFirstRequested={request.is_first_requested ?? false} />
            <StatusBadge status={request.status} />
            {!!request.confidence_score && <ConfidenceBadge score={request.confidence_score} />}
            <SourceFieldBadge sourceField={sourceField} />
            {request.is_reciprocal && (
              <span className="text-forest-600 dark:text-forest-400">Reciprocal</span>
            )}
          </div>
        </div>

        {/* Expand chevron */}
        {isExpanded ? (
          <ChevronDown className="text-muted-foreground h-5 w-5 flex-shrink-0" />
        ) : (
          <ChevronRight className="text-muted-foreground h-5 w-5 flex-shrink-0" />
        )}
      </button>

      {/* Expanded Details */}
      {isExpanded && <RequestDetails request={request} />}
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  const tone: ChipTone = status === 'resolved' ? 'ok' : status === 'pending' ? 'amber' : 'stone'

  return (
    <Chip shape="pill" tone={tone}>
      {status}
    </Chip>
  )
}

function ConfidenceBadge({ score }: { score: number }) {
  const textColor =
    score >= 0.95
      ? 'text-green-600 dark:text-green-400'
      : score >= 0.85
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-red-600 dark:text-red-400'

  return <span className={textColor}>{(score * 100).toFixed(0)}% confidence</span>
}

// Badge showing which source field the request came from
function SourceFieldBadge({ sourceField }: { sourceField: string | undefined }) {
  if (!sourceField) return null

  const label = formatSourceField(sourceField)

  return (
    <Chip shape="mark" tone={sourceFieldTone(sourceField)}>
      {label}
    </Chip>
  )
}

function RequestDetails({ request }: { request: EnhancedBunkRequest }) {
  // Check direct source_field first, then ai_reasoning.csv_source_field
  const sourceField = request.source_field ?? request.ai_reasoning?.csv_source_field

  return (
    <div className="border-border bg-muted/20 border-t px-4 pt-2 pb-4">
      {/* Original text with source field badge */}
      {request.original_text && (
        <div className="mb-4 rounded-lg bg-stone-100 p-3 dark:bg-stone-800/50">
          <div className="mb-1 flex items-center gap-2">
            <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              Original Text
            </p>
            <SourceFieldBadge sourceField={sourceField} />
          </div>
          <p className="text-foreground text-sm">{request.original_text}</p>
        </div>
      )}

      {/* Notes section */}
      {(request.parse_notes ?? request.socialize_explain ?? request.manual_notes) && (
        <div className="mb-4 space-y-2">
          {request.parse_notes && (
            <div className="flex items-start gap-2 text-sm">
              <span className="text-muted-foreground flex-shrink-0">AI Notes:</span>
              <span className="text-foreground italic">{request.parse_notes}</span>
            </div>
          )}
          {request.socialize_explain && (
            <div className="flex items-start gap-2 text-sm">
              <span className="text-muted-foreground flex-shrink-0">Socialize:</span>
              <span className="text-foreground italic">"{request.socialize_explain}"</span>
            </div>
          )}
          {request.manual_notes && (
            <div className="flex items-start gap-2 text-sm">
              <span className="text-muted-foreground flex-shrink-0">Manual Notes:</span>
              <span className="text-foreground italic">{request.manual_notes}</span>
            </div>
          )}
        </div>
      )}

      {/* Keywords found */}
      <KeywordsDisplay request={request} />

      {/* AI Reasoning */}
      <ReasoningDisplay request={request} />

      {/* Technical details grid */}
      <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <KeyValueRow variant="stacked" label="Record ID" mono>
          {request.id || 'N/A'}
        </KeyValueRow>
        <KeyValueRow variant="stacked" label="Requester ID">
          {String(request.requester_id || 'N/A')}
        </KeyValueRow>
        <KeyValueRow variant="stacked" label="Requestee ID">
          {request.requestee_id && request.requestee_id > 0
            ? String(request.requestee_id)
            : request.requestee_id
              ? `Unresolved (${request.requestee_id})`
              : 'None'}
        </KeyValueRow>
        <KeyValueRow variant="stacked" label="Requested Name" warning={isUnresolved(request)}>
          {nameAsked(request) ?? 'N/A'}
          {isUnresolved(request) ? ' (needs resolution)' : ''}
        </KeyValueRow>
        <KeyValueRow variant="stacked" label="Session ID">
          {String(request.session_id || 'N/A')}
        </KeyValueRow>
        <KeyValueRow variant="stacked" label="Year">
          {String(request.year || 'N/A')}
        </KeyValueRow>
        <KeyValueRow
          variant="stacked"
          label="Confidence"
          valueClass={
            (request.confidence_score ?? 0) >= 0.95
              ? 'text-green-600 dark:text-green-400'
              : (request.confidence_score ?? 0) >= 0.85
                ? 'text-amber-600 dark:text-amber-400'
                : (request.confidence_score ?? 0) > 0
                  ? 'text-red-600 dark:text-red-400'
                  : undefined
          }
        >
          {request.confidence_score ? `${(request.confidence_score * 100).toFixed(2)}%` : 'N/A'}
        </KeyValueRow>
        <KeyValueRow variant="stacked" label="Created">
          {request.created
            ? formatDateLook(new Date(request.created), 'usMonthDayYearTime')
            : 'N/A'}
        </KeyValueRow>
        <KeyValueRow variant="stacked" label="Updated">
          {request.updated
            ? formatDateLook(new Date(request.updated), 'usMonthDayYearTime')
            : 'N/A'}
        </KeyValueRow>
      </div>

      {/* Flags row */}
      <div className="border-border mt-3 flex gap-3 border-t pt-3 text-xs">
        <Chip shape="pill" tone={request.is_reciprocal ? 'ok' : 'stone'}>
          {request.is_reciprocal ? 'Reciprocal' : 'Not Reciprocal'}
        </Chip>
      </div>
    </div>
  )
}

// Helper to extract keywords array from various formats
function getKeywordsArray(request: EnhancedBunkRequest): string[] {
  // Direct keywords_found field (should be array)
  if (request.keywords_found) {
    if (Array.isArray(request.keywords_found)) {
      return request.keywords_found as string[]
    }
    // Handle if stored as JSON object with array
    if (typeof request.keywords_found === 'object' && 'keywords' in request.keywords_found) {
      return (request.keywords_found as { keywords: string[] }).keywords
    }
  }
  // Check metadata['keywords_found']
  const metadataKeywords = request.metadata?.['keywords_found']
  if (metadataKeywords) {
    if (Array.isArray(metadataKeywords)) {
      return metadataKeywords as string[]
    }
  }
  return []
}

// Helper to extract reasoning from various formats
function getReasoning(request: EnhancedBunkRequest): string | null {
  // Check ai_reasoning['reasoning'] (most common)
  const aiReasoning = request.ai_reasoning?.['reasoning']
  if (aiReasoning) {
    return aiReasoning as string
  }
  // Check metadata['ai_p1_reasoning'].reasoning
  const p1Reasoning = request.metadata?.['ai_p1_reasoning'] as { reasoning?: string } | undefined
  if (p1Reasoning?.reasoning) {
    return p1Reasoning.reasoning
  }
  return null
}

function KeywordsDisplay({ request }: { request: EnhancedBunkRequest }) {
  const keywords = getKeywordsArray(request)
  if (keywords.length === 0) return null

  return (
    <div className="mb-4 flex items-start gap-2">
      <Hash className="text-forest-500 mt-0.5 h-4 w-4 flex-shrink-0" />
      <div className="flex flex-wrap gap-1.5">
        {keywords.map((keyword, i) => (
          <Chip key={i} shape="pill" tone="line">
            {keyword}
          </Chip>
        ))}
      </div>
    </div>
  )
}

function ReasoningDisplay({ request }: { request: EnhancedBunkRequest }) {
  const reasoning = getReasoning(request)
  if (!reasoning) return null

  return (
    <div className="mb-4 flex items-start gap-2">
      <Zap className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-500" />
      <p className="text-muted-foreground text-sm leading-relaxed italic">{reasoning}</p>
    </div>
  )
}

export default ParsedRequestsPanel
