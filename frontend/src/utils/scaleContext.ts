/**
 * Scale Context System
 * Provides meaningful context for abstract numeric configuration values
 */

import type { ChipTone } from '../kit/chipLooks'

export type ScaleType =
  | 'penalty'
  | 'weight'
  | 'boost'
  | 'threshold'
  | 'multiplier'
  | 'count'
  | 'percentage'
  | 'days'
  | 'unknown'

interface ScaleLevel {
  threshold: number
  label: string
  tone: ChipTone
}

export interface ScaleDefinition {
  type: ScaleType
  min: number
  max: number
  unit: string
  levels: ScaleLevel[]
  description: string
  impactExplainer: (value: number, min?: number, max?: number) => string
}

export const SCALE_DEFINITIONS: Record<ScaleType, ScaleDefinition> = {
  penalty: {
    type: 'penalty',
    min: 0,
    max: 10000,
    unit: 'pts',
    levels: [
      {
        threshold: 0.15,
        label: 'Low',
        tone: 'sky',
      },
      {
        threshold: 0.4,
        label: 'Moderate',
        tone: 'amber',
      },
      {
        threshold: 0.7,
        label: 'High',
        tone: 'orange',
      },
      {
        threshold: 1,
        label: 'Critical',
        tone: 'red',
      },
    ],
    description:
      "Penalties are costs subtracted from the optimizer's score. One satisfied request ~ 800-1500 pts, so a penalty of 3000 costs about 3-4 requests worth.",
    impactExplainer: (v) => {
      const requestsEquiv = Math.round(v / 800)
      if (v < 1000)
        return `Worth ~${requestsEquiv} request${requestsEquiv !== 1 ? 's' : ''}. Optimizer may allow this violation to satisfy more requests.`
      if (v < 3000)
        return `Worth ~${requestsEquiv} requests. Moderately enforced: violations only when clearly beneficial.`
      if (v < 6000)
        return `Worth ~${requestsEquiv} requests. Strictly enforced: optimizer avoids unless absolutely necessary.`
      return `Worth ~${requestsEquiv}+ requests. Critical rule: optimizer will sacrifice many requests to avoid this.`
    },
  },
  weight: {
    type: 'weight',
    min: 0,
    max: 2,
    unit: 'x',
    levels: [
      {
        threshold: 0.3,
        label: 'Minor',
        tone: 'stone',
      },
      {
        threshold: 0.6,
        label: 'Standard',
        tone: 'sky',
      },
      {
        threshold: 0.85,
        label: 'Important',
        tone: 'amber',
      },
      {
        threshold: 1,
        label: 'Priority',
        tone: 'ok',
      },
    ],
    description:
      'Score weights (0-2) multiply how much a factor contributes. 1.0 = normal, 0.5 = half importance, 2.0 = double.',
    impactExplainer: (v) => {
      if (v < 0.3) return 'This factor has minimal influence on decisions.'
      if (v < 0.7) return 'This factor has moderate influence, typical for supporting criteria.'
      if (v < 1.2) return 'This factor is weighted at full importance.'
      return 'This factor has elevated importance and will strongly influence outcomes.'
    },
  },
  boost: {
    type: 'boost',
    min: 0,
    max: 100,
    unit: 'pts',
    levels: [
      {
        threshold: 0.2,
        label: 'Small',
        tone: 'stone',
      },
      {
        threshold: 0.4,
        label: 'Medium',
        tone: 'sky',
      },
      {
        threshold: 0.7,
        label: 'Large',
        tone: 'amber',
      },
      {
        threshold: 1,
        label: 'Major',
        tone: 'ok',
      },
    ],
    description:
      'Score boosts (0-100) add bonus points to scores. Think of them as "priority bumps" for special cases.',
    impactExplainer: (v) => {
      if (v < 10) return 'A small nudge that may tip close decisions.'
      if (v < 30) return 'A noticeable advantage that helps prioritize this case.'
      if (v < 60) return 'A significant bonus that makes this case stand out.'
      return 'A major priority boost that strongly favors this case.'
    },
  },
  threshold: {
    type: 'threshold',
    min: 0,
    max: 1,
    unit: '%',
    levels: [
      {
        threshold: 0.5,
        label: 'Lenient',
        tone: 'sky',
      },
      {
        threshold: 0.75,
        label: 'Moderate',
        tone: 'amber',
      },
      {
        threshold: 0.9,
        label: 'Strict',
        tone: 'orange',
      },
      {
        threshold: 1,
        label: 'Very Strict',
        tone: 'red',
      },
    ],
    description:
      'Confidence thresholds (0-100%) set the bar for automatic decisions. Higher = more certain before acting.',
    impactExplainer: (v, min = 0, max = 1) => {
      const pct = Math.round(v * 100)
      const normalized = (v - min) / (max - min)
      if (normalized < 0.5)
        return `System accepts decisions when ${pct}%+ confident. Many cases will pass automatically.`
      if (normalized < 0.75)
        return `System requires ${pct}%+ confidence. Most clear cases pass, ambiguous ones need review.`
      if (normalized < 0.9)
        return `System requires ${pct}%+ confidence. Only high-quality matches pass automatically.`
      return `System requires ${pct}%+ confidence. Very strict: most cases need manual review.`
    },
  },
  multiplier: {
    type: 'multiplier',
    min: 0.5,
    max: 3,
    unit: 'x',
    // On the 0.5-3 scale 1x sits at 0.2 and 2x at 0.6: below 1x is Reduced, 1x alone is Normal,
    // and High starts at 2x. The same cuts as impactExplainer below.
    levels: [
      {
        threshold: 0.1999,
        label: 'Reduced',
        tone: 'stone',
      },
      {
        threshold: 0.2001,
        label: 'Normal',
        tone: 'sky',
      },
      {
        threshold: 0.5999,
        label: 'Elevated',
        tone: 'amber',
      },
      {
        threshold: 1,
        label: 'High',
        tone: 'ok',
      },
    ],
    description:
      'Importance multipliers (0.5-3x) scale how much weight a source or factor carries. 1x = baseline importance.',
    impactExplainer: (v) => {
      if (v < 1)
        return `This source carries ${Math.round(v * 100)}% of normal weight: less influential.`
      if (v === 1) return `This source carries normal weight in decisions.`
      if (v < 2) return `This source is ${v}x more important than baseline.`
      return `This source is heavily weighted at ${v}x normal importance.`
    },
  },
  count: {
    type: 'count',
    min: 0,
    max: 10,
    unit: '',
    levels: [
      {
        threshold: 0.3,
        label: 'Few',
        tone: 'stone',
      },
      {
        threshold: 0.6,
        label: 'Some',
        tone: 'sky',
      },
      {
        threshold: 1,
        label: 'Many',
        tone: 'amber',
      },
    ],
    description: 'A count or quantity setting.',
    impactExplainer: (v) => `Set to ${v}.`,
  },
  percentage: {
    type: 'percentage',
    min: 0,
    max: 100,
    unit: '%',
    levels: [
      {
        threshold: 0.33,
        label: 'Low',
        tone: 'sky',
      },
      {
        threshold: 0.66,
        label: 'Medium',
        tone: 'amber',
      },
      {
        threshold: 1,
        label: 'High',
        tone: 'ok',
      },
    ],
    description: 'A percentage value (0-100%).',
    impactExplainer: (v) => `Set to ${Math.round(v)}%.`,
  },
  days: {
    type: 'days',
    min: 1,
    max: 365,
    unit: ' days',
    levels: [
      {
        threshold: 0.1,
        label: 'Short',
        tone: 'sky',
      },
      {
        threshold: 0.3,
        label: 'Medium',
        tone: 'amber',
      },
      {
        threshold: 1,
        label: 'Long',
        tone: 'ok',
      },
    ],
    description: 'Duration in days.',
    impactExplainer: (v) => `Data retained for ${v} days.`,
  },
  unknown: {
    type: 'unknown',
    min: 0,
    max: 100,
    unit: '',
    levels: [],
    description: '',
    impactExplainer: () => '',
  },
}

/**
 * Infer scale type from the config key and the setting's range. Never from the value it holds: a
 * source weight (0.5-3) read as a confidence threshold while it stood at 1 or less.
 */
export function inferScaleType(
  configKey: string,
  metadata?: Record<string, unknown> | null
): ScaleType {
  const key = configKey.toLowerCase()

  // Check metadata first for explicit scale_type
  if (metadata?.['scale_type']) {
    return metadata['scale_type'] as ScaleType
  }

  const rawMaxVal = metadata?.['max_value']
  const maxVal = typeof rawMaxVal === 'number' ? rawMaxVal : null
  // A key with no range is taken at its word.
  const within = (limit: number) => maxVal === null || maxVal <= limit
  const countsWholeThings =
    maxVal !== null &&
    maxVal > 1 &&
    maxVal <= 50 &&
    Number.isInteger(maxVal) &&
    Number.isInteger(metadata?.['min_value'])

  // Infer from key name patterns (order matters - more specific checks first)
  if (key.includes('penalty') || key.includes('violation')) return 'penalty'
  // Season setup's "Limited at": how full a session is, in percent. Its row carries no metadata.
  if (key === 'limited_threshold') return 'percentage'
  if (key.includes('threshold')) return countsWholeThings ? 'count' : 'threshold'
  if (key.includes('confidence') && within(1)) return 'threshold'
  if (key.includes('boost') || key.includes('bonus')) return 'boost'
  if (key.includes('days') || key.includes('retention')) return 'days'
  if (
    key.includes('percentage') ||
    key.includes('percent') ||
    (key.includes('ratio') && within(100))
  )
    return 'percentage'
  if (
    key.includes('years') ||
    key.includes('count') ||
    key.includes('connections') ||
    key.includes('limit') ||
    key.includes('size') ||
    ((key.includes('max') || key.includes('min')) && countsWholeThings)
  )
    return 'count'
  if (key.includes('weight') && within(2)) return 'weight'
  if (
    key.includes('multiplier') ||
    key.includes('importance') ||
    (key.includes('weight') && within(3))
  )
    return 'multiplier'

  // The key says nothing: a small enough range does. A wider one (seconds, 1-600) has no scale.
  if (maxVal === null || maxVal <= 0) return 'unknown'
  if (maxVal <= 1) return 'threshold'
  if (maxVal <= 3) return 'multiplier'

  return 'unknown'
}

/**
 * Get the impact level for a value within its scale
 */
export function getImpactLevel(
  scaleType: ScaleType,
  value: number,
  metadata?: Record<string, unknown> | null
): { label: string; tone: ChipTone } | null {
  const scale = SCALE_DEFINITIONS[scaleType]
  if (scale.levels.length === 0) return null

  // 1x is normal in every setting, so a multiplier is read on its own scale, not the setting's range.
  const range = scaleType === 'multiplier' ? null : metadata
  const rawMinValue = range?.['min_value']
  const minValue = typeof rawMinValue === 'number' ? rawMinValue : scale.min
  const rawMaxValue = range?.['max_value']
  const maxValue = typeof rawMaxValue === 'number' ? rawMaxValue : scale.max

  const normalizedValue = (value - minValue) / (maxValue - minValue)
  const clampedValue = Math.max(0, Math.min(1, normalizedValue))

  for (const level of scale.levels) {
    if (clampedValue <= level.threshold) {
      return level
    }
  }
  return scale.levels.at(-1) ?? null
}
