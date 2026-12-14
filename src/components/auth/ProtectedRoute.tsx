import { Navigate } from 'react-router-dom'
import { useAuth } from '../../contexts/authHooks'
import { SessionError, SessionLoading } from './SessionLoading'

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading, initializationError, initializationDelayed, retryInitialization } = useAuth()

  if (isLoading) {
    return <SessionLoading delayed={initializationDelayed} />
  }

  if (initializationError) {
    return <SessionError message={initializationError} onRetry={retryInitialization} />
  }

  if (!isAuthenticated) {
    return <Navigate to="/" replace />
  }

  return <>{children}</>
}
