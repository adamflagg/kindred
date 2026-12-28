import { render, screen } from '@testing-library/react'
import { Package, Send } from 'lucide-react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { BandButton, BandPlace, BandWord, BandWordLink } from './BandActions'
import { FailedLine } from './QueryGuard'

describe('what stands on the green band of a board', () => {
  it.each([
    ['sky', 'bg-sky-200'],
    ['white', 'bg-white'],
    ['red', 'bg-red-600'],
    ['outline', 'border-white/45'],
  ] as const)('draws a %s button', (tone, look) => {
    render(
      <BandButton tone={tone} icon={<Send />} count={3}>
        Push
      </BandButton>
    )
    const button = screen.getByRole('button', { name: /^Push/ })
    expect(button).toHaveTextContent('3')
    expect(button).toHaveClass(look, 'h-[30px]')
    expect(button).toHaveAttribute('type', 'button')
  })

  it('shows no count until it is known', () => {
    render(<BandButton tone="white">Push</BandButton>)
    expect(screen.getByRole('button').textContent).toBe('Push')
  })

  it('says where you are: a word before a draft, gold on CampMinder, a long name cut', () => {
    const { rerender, container } = render(
      <BandPlace icon={Package} word="Draft" label="Draft mode: Plan C" name="Plan C" />
    )
    expect(container.textContent).toBe('DraftPlan C')
    expect(screen.getByLabelText('Draft mode: Plan C')).toHaveTextContent('Draft')
    expect(screen.getByLabelText('Draft mode: Plan C')).toHaveClass('font-bold', 'text-green-300')
    expect(screen.getByText('Plan C')).toHaveClass('truncate')
    rerender(<BandPlace live icon={Package} label="Viewing CampMinder data" name="CampMinder" />)
    expect(container.firstElementChild).toHaveClass('text-amber-300')
  })

  it('writes a word to press and a word that links, readable on green', () => {
    render(
      <MemoryRouter>
        <BandWord>Manage</BandWord>
        <BandWordLink to="/x">Compare</BandWordLink>
      </MemoryRouter>
    )
    expect(screen.getByRole('button', { name: 'Manage' })).toHaveClass('text-white/80')
    expect(screen.getByRole('link', { name: 'Compare' })).toHaveClass('text-white/80')
  })

  it('writes a failed read so that it reads on green', () => {
    render(
      <FailedLine look="band" onRetry={() => {}}>
        Couldn&apos;t load the scenarios.
      </FailedLine>
    )
    expect(screen.getByText(/Couldn't load/)).toHaveClass('text-red-200')
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass('text-white')
  })
})
