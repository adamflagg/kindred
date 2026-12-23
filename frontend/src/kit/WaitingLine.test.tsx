import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { WaitingLine, WaitingScope } from './WaitingLine'
import { useWaiting } from './waiting'

describe('WaitingLine', () => {
  it('says how many are waiting and that the number beside it will rise', () => {
    const { container } = render(<WaitingLine count={1234} />)
    expect(container).toHaveTextContent('1,234 waiting for approval, so this will rise')
    expect(container.querySelector('b')).toHaveTextContent('1,234 waiting for approval')
    expect(container.querySelector('svg')).toBeInTheDocument()
  })

  it('draws nothing with no count', () => {
    const { container } = render(<WaitingLine count={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('WaitingScope', () => {
  const Probe = () => <span>{useWaiting() ? 'waiting' : 'settled'}</span>

  it('tells the changes inside it that the number is still rising', () => {
    render(
      <WaitingScope on>
        <Probe />
      </WaitingScope>
    )
    expect(screen.getByText('waiting')).toBeInTheDocument()
  })

  it('leaves them alone when off, and on a page without one', () => {
    render(
      <>
        <WaitingScope on={false}>
          <Probe />
        </WaitingScope>
        <Probe />
      </>
    )
    expect(screen.getAllByText('settled')).toHaveLength(2)
  })
})
