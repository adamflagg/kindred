// Capture proof for family `chip` (03c, commit A): the "?" token of the admin scale guide.
import { render } from '@testing-library/react'
import { describe, it } from 'vitest'

import { ScaleGuideSidebar } from '../../components/admin/ScaleGuideSidebar'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

describe('chip capture 03c: admin scale', () => {
  it('components/admin/ScaleGuideSidebar.tsx "?" token', () => {
    localStorage.setItem('scaleGuideOpen', 'true')
    const { container } = render(<ScaleGuideSidebar />)
    expectFixture('chip', 'scale-guide-sidebar-open', normalisedHtml(container))
  })
})
