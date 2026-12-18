import { describe, expect, it } from 'vitest'
import {
  AVAIL_TONE,
  CATEGORY_FALLBACK,
  CATEGORY_PALETTE,
  CHART_BORDER,
  CHART_CARD,
  CHART_FOREGROUND,
  CHART_GREY,
  CHART_GRID,
  CHART_HUE,
  CHART_INK,
  CHART_INK_FAINT,
  CHART_PRIMARY,
  DIVERGING_TONE,
  FOREST_FILL,
  HEAT_TONE,
  HERO_KEY_TONE,
  KEY_ICON_TONE,
  PRIOR_YEAR_FALLBACK,
  PRIOR_YEAR_PALETTE,
  RANK_RAMP,
  SESSION_PALETTE,
  SESSION_PALETTE_NONE,
  SPEND_OVER_STRIPES,
  SPEND_ROUND_FILL,
  TRACK_TONE,
  YEAR_PALETTE,
} from './chartLook'

describe('chartLook', () => {
  it('keeps every series hue byte-equal to the literal it replaces', () => {
    expect(CHART_HUE).toEqual({
      green: 'hsl(160, 100%, 35%)',
      gold: 'hsl(42, 92%, 50%)',
      blue: 'hsl(200, 70%, 50%)',
      purple: 'hsl(280, 60%, 50%)',
      rose: 'hsl(350, 70%, 50%)',
      lime: 'hsl(100, 60%, 45%)',
      orange: 'hsl(30, 80%, 50%)',
      teal: 'hsl(180, 60%, 45%)',
      red: 'hsl(0, 70%, 50%)',
      redStrong: 'hsl(0, 75%, 50%)',
      mint: 'hsl(150, 60%, 45%)',
      mintSoft: 'hsl(150, 40%, 65%)',
      coral: 'hsl(0, 65%, 55%)',
      coralSoft: 'hsl(0, 40%, 70%)',
      violet: 'hsl(270, 60%, 55%)',
      leaf: 'hsl(140, 60%, 40%)',
      plum: 'hsl(280, 60%, 55%)',
      slate: 'hsl(200, 15%, 55%)',
      greyLight: 'hsl(0, 0%, 75%)',
    })
    expect(Object.keys(CHART_HUE)).toHaveLength(19)
    expect(CHART_INK).toBe('hsl(var(--muted-foreground))')
    expect(CHART_PRIMARY).toBe('hsl(var(--primary))')
    expect(CHART_CARD).toBe('hsl(var(--card))')
    expect(CHART_FOREGROUND).toBe('hsl(var(--foreground))')
    expect(CHART_BORDER).toBe('hsl(var(--border))')
    expect(CHART_GREY).toBe('hsl(0, 0%, 50%)')
    expect(CHART_INK_FAINT).toBe('hsl(var(--muted-foreground) / 0.45)')
  })

  it('keeps the palettes in their original order', () => {
    expect(CATEGORY_PALETTE).toEqual([
      'hsl(160, 100%, 35%)',
      'hsl(42, 92%, 50%)',
      'hsl(200, 70%, 50%)',
      'hsl(280, 60%, 50%)',
      'hsl(350, 70%, 50%)',
      'hsl(100, 60%, 45%)',
      'hsl(30, 80%, 50%)',
      'hsl(180, 60%, 45%)',
    ])
    expect(CATEGORY_FALLBACK).toBe('#00b36b')
    expect(YEAR_PALETTE).toEqual([
      'hsl(42, 92%, 50%)',
      'hsl(160, 100%, 35%)',
      'hsl(200, 70%, 50%)',
      'hsl(280, 60%, 50%)',
      'hsl(350, 70%, 50%)',
    ])
    expect(PRIOR_YEAR_PALETTE).toEqual([
      'hsl(220, 60%, 65%)',
      'hsl(280, 50%, 60%)',
      'hsl(35, 70%, 55%)',
      'hsl(340, 55%, 60%)',
      'hsl(180, 50%, 45%)',
    ])
    expect(PRIOR_YEAR_FALLBACK).toBe('hsl(220, 60%, 65%)')
    expect(SESSION_PALETTE).toEqual([
      '#059669',
      '#2563eb',
      '#7c3aed',
      '#d97706',
      '#dc2626',
      '#0891b2',
      '#c026d3',
      '#65a30d',
    ])
    expect(SESSION_PALETTE_NONE).toBe('#9ca3af')
  })

  it("keeps the tones as today's class strings", () => {
    expect(FOREST_FILL).toBe('bg-forest-700 dark:bg-forest-400')
    expect(TRACK_TONE).toEqual({
      red: 'bg-red-500',
      orange: 'bg-orange-500',
      yellow: 'bg-yellow-500',
      green: 'bg-green-500',
      amber: 'bg-amber-500',
      emerald: 'bg-emerald-500',
      redSoft: 'bg-red-400 dark:bg-red-600',
      amberSoft: 'bg-amber-400 dark:bg-amber-600',
      primary: 'bg-primary',
    })
    expect(RANK_RAMP).toEqual([
      'bg-amber-500',
      'bg-sky-400',
      'bg-emerald-400',
      'bg-violet-400',
      'bg-rose-400',
    ])
    expect(DIVERGING_TONE).toEqual({
      good: 'bg-forest-600 dark:bg-forest-400',
      bad: 'bg-red-600 dark:bg-red-400',
    })
    expect(HEAT_TONE).toEqual({
      low: 'bg-red-600/80',
      mid: 'bg-amber-500/80',
      high: 'bg-emerald-600/80',
    })
    expect(AVAIL_TONE).toEqual({
      open: 'bg-emerald-100 dark:bg-emerald-900/40',
      limited: 'bg-amber-200 dark:bg-amber-800/50',
      full: 'bg-red-200 dark:bg-red-900/50',
      na: 'bg-neutral-200 dark:bg-neutral-700',
    })
    expect(HERO_KEY_TONE).toEqual({
      done: 'bg-forest-700 dark:bg-forest-500',
      progress: 'bg-forest-500 dark:bg-forest-600',
    })
    expect(KEY_ICON_TONE).toEqual({
      forest: 'text-forest-600 dark:text-forest-400',
      amber: 'text-amber-500 dark:text-amber-400',
    })
  })

  it('keeps the spend meter fills as RoundsBudgetBar has them', () => {
    expect(SPEND_ROUND_FILL).toEqual({
      1: 'bg-primary',
      2: 'bg-[color-mix(in_oklab,var(--color-primary)_55%,var(--color-card))]',
      3: 'bg-[color-mix(in_oklab,var(--color-primary)_28%,var(--color-card))]',
    })
    expect(SPEND_OVER_STRIPES).toBe(
      'bg-[repeating-linear-gradient(45deg,var(--color-amber-500)_0_3px,var(--color-amber-200)_3px_6px)] dark:bg-[repeating-linear-gradient(45deg,var(--color-amber-400)_0_3px,var(--color-amber-800)_3px_6px)]'
    )
  })

  it('draws the grid every line chart draws', () => {
    expect(CHART_GRID).toEqual({ strokeDasharray: '3 3', className: 'stroke-border' })
  })
})
