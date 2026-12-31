import { MemoryRouter } from 'react-router'
import { ConfirmWindow } from '../kit/ConfirmWindow'

/** The window `askConfirm` asks in, which App mounts, for a test that renders one page alone and outside a router. */
export function AskedWindow() {
  return (
    <MemoryRouter>
      <ConfirmWindow />
    </MemoryRouter>
  )
}
