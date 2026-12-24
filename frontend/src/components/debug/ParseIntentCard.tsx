/**
 * ParseIntentCard - Displays a single parsed intent from Phase 1
 *
 * Features distinct styling per request type and shows all parsed data
 * including keywords, reasoning, and temporal info when present.
 * A plain ruled box; the request type keeps its own ink.
 */

import { KIT_SMALL } from '../../kit/tokens'
import { AlertCircle, Clock, Hash, MessageSquare, Target, Zap } from 'lucide-react'
import { Chip } from '../../kit/Chip'
import { REQUEST_TYPE_COLORS } from './types'
import type { ParsedIntent } from './types'
import { Card } from '../../kit/CardSurface'

interface ParseIntentCardProps {
  intent: ParsedIntent
  index: number
}

const DEFAULT_COLORS = {
  text: 'text-foreground',
}

export function ParseIntentCard({ intent, index }: ParseIntentCardProps) {
  const colors = REQUEST_TYPE_COLORS[intent.request_type] ?? DEFAULT_COLORS

  const formatRequestType = (type: string) => {
    return type
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  }

  return (
    <Card surface="flat" className="px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground font-mono text-xs">#{index + 1}</span>
        <span className={`inline-flex items-center gap-1.5 text-sm font-semibold ${colors.text}`}>
          <Target className="h-4 w-4" />
          {formatRequestType(intent.request_type)}
        </span>
        <span className={`${KIT_SMALL} ml-auto`}>Position in text: {intent.list_position}</span>
      </div>
      {intent.target_name && (
        <div className="text-foreground mt-1 font-semibold">{intent.target_name}</div>
      )}

      {/* Details section */}
      <div className="mt-1.5 space-y-2 empty:hidden">
        {/* Keywords */}
        {intent.keywords_found.length > 0 && (
          <div className="flex items-start gap-2">
            <Hash className="text-forest-500 mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
            <div className="flex flex-wrap gap-1.5">
              {intent.keywords_found.map((keyword, i) => (
                <Chip
                  key={i}
                  shape="md-2x0.5-xs-m+f+border"
                  tone="white_80.foreground.b-bark-200.d-bark-700_50.noink"
                >
                  {keyword}
                </Chip>
              ))}
            </div>
          </div>
        )}

        {/* Parse notes */}
        {intent.parse_notes && (
          <div className="flex items-start gap-2">
            <MessageSquare className="text-forest-500 mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
            <p className="text-muted-foreground text-sm leading-relaxed">{intent.parse_notes}</p>
          </div>
        )}

        {/* Reasoning (expandable or shown if short) */}
        {intent.reasoning && (
          <div className="flex items-start gap-2">
            <Zap className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-amber-500" />
            <p className="text-muted-foreground text-sm leading-relaxed italic">
              {intent.reasoning}
            </p>
          </div>
        )}

        {/* Temporal info */}
        {intent.temporal_info && (
          <div
            className={`flex items-start gap-2 rounded-lg px-3 py-2 ${intent.temporal_info.is_superseded ? 'border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-900/20' : 'bg-forest-50 dark:bg-forest-900/20 border-forest-200 dark:border-forest-800 border'} `}
          >
            <Clock
              className={`mt-0.5 h-3.5 w-3.5 flex-shrink-0 ${intent.temporal_info.is_superseded ? 'text-amber-600' : 'text-forest-600'}`}
            />
            <div className="text-sm">
              {intent.temporal_info.date && (
                <span className="font-medium">Date: {intent.temporal_info.date}</span>
              )}
              {intent.temporal_info.is_superseded && (
                <span className="ml-2 text-amber-700 dark:text-amber-400">
                  (Superseded: {intent.temporal_info.supersedes_reason})
                </span>
              )}
            </div>
          </div>
        )}

        {/* Needs clarification flag */}
        {intent.needs_clarification && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 dark:border-rose-800 dark:bg-rose-900/20">
            <AlertCircle className="h-3.5 w-3.5 flex-shrink-0 text-rose-600" />
            <span className="text-sm font-semibold text-rose-700 dark:text-rose-400">
              Needs clarification
            </span>
          </div>
        )}
      </div>
    </Card>
  )
}
