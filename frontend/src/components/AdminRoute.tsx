import { useAuth } from '../contexts/AuthContext'
import { useIsAdmin } from '../hooks/useIsAdmin'
import { FullPageSpinner } from '../kit/States'
import PermissionDeniedPage from '../pages/PermissionDeniedPage'

interface AdminRouteProps {
  children: React.ReactNode
}

export const AdminRoute = ({ children }: AdminRouteProps) => {
  const { isLoading } = useAuth()
  const isAdmin = useIsAdmin()

  if (isLoading) {
    return <FullPageSpinner />
  }

  if (!isAdmin) {
    return <PermissionDeniedPage />
  }

  return <>{children}</>
}
