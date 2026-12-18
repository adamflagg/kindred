import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import '../../index.css'
import { KIT_REGISTRY } from '../registry'
import { KitGallery } from './KitGallery'

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <MemoryRouter>
      <KitGallery registry={KIT_REGISTRY} />
    </MemoryRouter>
  </StrictMode>
)
