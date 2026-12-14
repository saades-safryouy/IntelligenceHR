import { Brand } from '../layout/Brand'
import { usePreferences } from '../../app/preferences'
import './SessionLoading.css'

export function SessionLoading({ delayed = false }: { delayed?: boolean }) {
  const { theme } = usePreferences()
  return (
    <div className="session-loading" role="status" aria-live="polite" aria-busy="true">
      <div className="session-loading-card">
        <Brand theme={theme} />
        <span className="session-spinner" aria-hidden="true" />
        <p className="session-loading-label">
          {delayed ? 'Waking the server…' : 'Restoring secure session…'}
        </p>
        {delayed && (
          <p className="session-loading-description">
            The server is starting up. This can take up to a minute.
          </p>
        )}
      </div>
    </div>
  )
}

export function SessionError({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  const { theme } = usePreferences()
  return (
    <div className="session-loading" role="alert">
      <div className="session-loading-card">
        <Brand theme={theme} />
        <p className="session-loading-label">We couldn’t restore your session.</p>
        <p className="session-loading-description">{message}</p>
        <button className="button primary" onClick={onRetry}>
          Try again
        </button>
      </div>
    </div>
  )
}
