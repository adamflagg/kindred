import { BookOpen, ExternalLink } from 'lucide-react'
import { getDocsUrl } from '../config/branding'
import { useHelpKey } from './useHelpKey'
import { NAV_MENU_ICON } from '../kit/AppNav'
import { menuItemClass } from '../kit/menuStyles'

/** Help-menu link to the guide page for the current screen. Hidden when the build has no docs_url. */
export function StaffGuideMenuItem({ onNavigate }: { onNavigate: () => void }) {
  const key = useHelpKey()
  const base = getDocsUrl()
  if (!base) return null
  return (
    <a
      href={`${base.replace(/\/+$/, '')}/go/${key}/`}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onNavigate}
      className={menuItemClass('account')}
    >
      <BookOpen className={NAV_MENU_ICON} />
      Staff Guide
      <ExternalLink className="text-muted-foreground ml-auto h-3 w-3" />
    </a>
  )
}
