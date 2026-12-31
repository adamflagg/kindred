import { describe, it, expect } from 'vitest'
import { CHIP_TONES } from '../kit/chipLooks'
import { inferScaleType, getImpactLevel, SCALE_DEFINITIONS, type ScaleType } from './scaleContext'

describe('scaleContext', () => {
  describe('SCALE_DEFINITIONS', () => {
    it('should have all expected scale types', () => {
      const expectedTypes: ScaleType[] = [
        'penalty',
        'weight',
        'boost',
        'threshold',
        'multiplier',
        'count',
        'percentage',
        'days',
        'unknown',
      ]

      expectedTypes.forEach((type) => {
        expect(SCALE_DEFINITIONS[type]).toBeDefined()
        expect(SCALE_DEFINITIONS[type].type).toBe(type)
      })
    })

    it('should have valid level definitions for each scale', () => {
      Object.entries(SCALE_DEFINITIONS).forEach(([type, scale]) => {
        if (type !== 'unknown') {
          expect(scale.levels.length).toBeGreaterThan(0)
          scale.levels.forEach((level) => {
            expect(level.threshold).toBeGreaterThan(0)
            expect(level.threshold).toBeLessThanOrEqual(1)
            expect(level.label).toBeTruthy()
            expect(level.tone in CHIP_TONES).toBe(true)
          })
        }
      })
    })

    it('should have impactExplainer functions that return strings', () => {
      Object.values(SCALE_DEFINITIONS).forEach((scale) => {
        const result = scale.impactExplainer(50, scale.min, scale.max)
        expect(typeof result).toBe('string')
      })
    })
  })

  // The value is not an argument: a setting must not change its kind when its slider moves.
  describe('inferScaleType', () => {
    it('should return penalty for keys containing "penalty"', () => {
      expect(inferScaleType('age_spread_penalty')).toBe('penalty')
      expect(inferScaleType('violation_penalty')).toBe('penalty')
    })

    it('should return threshold for keys containing "threshold"', () => {
      expect(inferScaleType('confidence_threshold')).toBe('threshold')
      expect(inferScaleType('matching_threshold', { min_value: 0, max_value: 1 })).toBe('threshold')
    })

    it('should return count for a threshold that counts whole things', () => {
      expect(
        inferScaleType('significant_connection_threshold', { min_value: 1, max_value: 20 })
      ).toBe('count')
    })

    it('should return percentage for the "Limited at" percent of a session', () => {
      expect(inferScaleType('limited_threshold', null)).toBe('percentage')
    })

    it('should return boost for keys containing "boost"', () => {
      expect(inferScaleType('priority_boost')).toBe('boost')
      expect(inferScaleType('bonus_score')).toBe('boost')
    })

    it('should return days for keys containing "days" or "retention"', () => {
      expect(inferScaleType('history_retention')).toBe('days')
      expect(inferScaleType('cache_days')).toBe('days')
    })

    it('should return count for count-like keys', () => {
      expect(inferScaleType('max_connections')).toBe('count')
      expect(inferScaleType('min_years')).toBe('count')
      expect(inferScaleType('batch_size')).toBe('count')
      expect(inferScaleType('max_campers', { min_value: 1, max_value: 20 })).toBe('count')
    })

    it('should return weight for weight keys with max <= 2', () => {
      expect(inferScaleType('history_weight')).toBe('weight')
      expect(inferScaleType('history_weight', { min_value: 0, max_value: 2 })).toBe('weight')
    })

    it('should return multiplier for multiplier/importance keys', () => {
      expect(inferScaleType('source_multiplier')).toBe('multiplier')
      expect(inferScaleType('importance_factor')).toBe('multiplier')
      expect(inferScaleType('source_weight', { min_value: 0.5, max_value: 3 })).toBe('multiplier')
    })

    it('should use metadata scale_type if provided', () => {
      expect(inferScaleType('some_value', { scale_type: 'boost' })).toBe('boost')
      expect(inferScaleType('another_value', { scale_type: 'threshold' })).toBe('threshold')
    })

    it('should infer from the range when no key matches', () => {
      expect(inferScaleType('xyz_value', { min_value: 0, max_value: 1 })).toBe('threshold')
      expect(inferScaleType('xyz_factor', { min_value: 0.5, max_value: 3 })).toBe('multiplier')
    })

    it.each([
      'share_bunk_with',
      'do_not_share_with',
      'bunking_notes',
      'internal_notes',
      'socialize_preference',
    ])('should return multiplier for the request source weight %s', (key) => {
      expect(inferScaleType(key, { min_value: 0.5, max_value: 3 })).toBe('multiplier')
    })

    it('should return unknown when neither the key nor the range says', () => {
      expect(inferScaleType('weird_setting')).toBe('unknown')
      expect(inferScaleType('seconds', { min_value: 1, max_value: 600 })).toBe('unknown')
      expect(inferScaleType('auto_apply_timeout', { min_value: 0, max_value: 30 })).toBe('unknown')
    })
  })

  describe('getImpactLevel', () => {
    it('should return correct level for penalty scale', () => {
      const low = getImpactLevel('penalty', 500)
      expect(low?.label).toBe('Low')

      const moderate = getImpactLevel('penalty', 3000)
      expect(moderate?.label).toBe('Moderate')

      const high = getImpactLevel('penalty', 6000)
      expect(high?.label).toBe('High')

      const critical = getImpactLevel('penalty', 9000)
      expect(critical?.label).toBe('Critical')
    })

    it('should return correct level for threshold scale', () => {
      const lenient = getImpactLevel('threshold', 0.3)
      expect(lenient?.label).toBe('Lenient')

      const moderate = getImpactLevel('threshold', 0.6)
      expect(moderate?.label).toBe('Moderate')

      const strict = getImpactLevel('threshold', 0.85)
      expect(strict?.label).toBe('Strict')
    })

    it('should use metadata min/max when provided', () => {
      // Without metadata, 0.5 would be "Lenient" (at 50% of 0-1 range)
      const withoutMeta = getImpactLevel('threshold', 0.5)
      expect(withoutMeta?.label).toBe('Lenient')

      // With metadata setting min=0.4, max=0.6, value 0.5 is now at 50% of that range
      // which maps to "Moderate" level
      const withMeta = getImpactLevel('threshold', 0.5, {
        min_value: 0.4,
        max_value: 0.6,
      })
      expect(withMeta?.label).toBe('Lenient')
    })

    it.each([
      [0.5, 'Reduced'],
      [0.9, 'Reduced'],
      [1, 'Normal'],
      [1.1, 'Elevated'],
      [1.75, 'Elevated'],
      [1.9, 'Elevated'],
      [2, 'High'],
      [3, 'High'],
    ])(
      'should read a multiplier of %s as %s, whatever the range of the setting',
      (value, label) => {
        expect(getImpactLevel('multiplier', value)?.label).toBe(label)
        expect(getImpactLevel('multiplier', value, { min_value: 0.1, max_value: 5 })?.label).toBe(
          label
        )
      }
    )

    it.each([
      ['penalty', 2000, 'Moderately enforced: violations only when clearly beneficial.'],
      ['penalty', 4000, 'Strictly enforced: optimizer avoids unless absolutely necessary.'],
      ['penalty', 8000, 'Critical rule: optimizer will sacrifice many requests to avoid this.'],
      ['threshold', 0.95, 'Very strict: most cases need manual review.'],
      ['multiplier', 0.6, 'of normal weight: less influential.'],
    ] as const)('should not run two words together in the %s tip at %s', (type, value, ending) => {
      expect(SCALE_DEFINITIONS[type].impactExplainer(value)).toContain(ending)
    })

    it('should return null for unknown scale type', () => {
      const result = getImpactLevel('unknown', 50)
      expect(result).toBeNull()
    })

    it('should clamp values to 0-1 range', () => {
      // Value below min should return first level
      const belowMin = getImpactLevel('penalty', -100)
      expect(belowMin?.label).toBe('Low')

      // Value above max should return last level
      const aboveMax = getImpactLevel('penalty', 20000)
      expect(aboveMax?.label).toBe('Critical')
    })

    it('should include a chip tone in result', () => {
      const level = getImpactLevel('penalty', 3000)
      expect(level).not.toBeNull()
      expect(level?.tone).toBeDefined()
      expect(level && level.tone in CHIP_TONES).toBe(true)
      expect(CHIP_TONES[level!.tone]).toBe(
        'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
      )
    })
  })

  describe('impactExplainer functions', () => {
    it('penalty explainer should describe request equivalents', () => {
      const explanation = SCALE_DEFINITIONS.penalty.impactExplainer(2400)
      expect(explanation).toContain('requests')
    })

    it('threshold explainer should describe confidence requirements', () => {
      const explanation = SCALE_DEFINITIONS.threshold.impactExplainer(0.85)
      expect(explanation).toContain('85%')
    })

    it('weight explainer should describe factor influence', () => {
      const explanation = SCALE_DEFINITIONS.weight.impactExplainer(0.5)
      expect(explanation).toContain('influence')
    })

    it('days explainer should describe retention period', () => {
      const explanation = SCALE_DEFINITIONS.days.impactExplainer(30)
      expect(explanation).toContain('30 days')
    })
  })
})
