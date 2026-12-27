import { describe, expect, it } from 'vitest'
import { unpairedLight } from './unpairedLight'

const found = (className: string) => {
  const el = document.createElement('p')
  el.className = className
  return unpairedLight(el)
}

describe('unpairedLight', () => {
  it.each([
    'text-stone-500',
    'text-gray-500 dark:text-xs',
    'text-red-700 dark:text-[13px]',
    'bg-white',
    'hover:decoration-stone-700 dark:decoration-current',
    'border-red-200 dark:border-2',
    'border-red-200 dark:border-[1.5px]',
    'border-t border-t-amber-300',
    'border-t-amber-300 dark:border-l-amber-800',
    'border-b-white',
  ])('reports %s', (className) => {
    expect(found(className)).toHaveLength(1)
  })

  it.each([
    'text-stone-500 dark:text-muted-foreground',
    'text-red-500',
    'bg-white dark:bg-card',
    'bg-amber-50 dark:bg-[color-mix(in_oklab,var(--color-amber-900)_30%,var(--color-card))]',
    'hover:decoration-stone-700 dark:hover:decoration-current',
    'border-red-200 dark:border-red-900/60',
    'border-t-amber-300 dark:border-t-amber-800',
    'border-t-amber-300 dark:border-amber-800',
  ])('accepts %s', (className) => {
    expect(found(className)).toEqual([])
  })
})
