import type { ReactNode, ErrorInfo } from 'react'
import { Component } from 'react'
import { RefreshCw } from 'lucide-react'
import { ErrorPanel } from '../kit/States'
import { isChunkLoadError } from '../utils/chunkLoadError'
import { shouldAutoReload, autoReload } from '../utils/autoReload'
import { BUTTON_LOOK } from '../kit/buttonLooks'

interface Props {
  children: ReactNode
  fallback?: (error: Error, reset: () => void) => ReactNode
}

interface State {
  hasError: boolean
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): State {
    // Update state so the next render will show the fallback UI
    return { hasError: true, error }
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // Auto-reload for chunk load errors (stale deployment)
    if (isChunkLoadError(error)) {
      if (shouldAutoReload()) {
        autoReload()
        return // Don't report error if we're reloading
      }
      // If within cooldown, fall through to show fallback UI
    }

    // React 19 feature: reportError for better error tracking
    if ('reportError' in window && typeof window.reportError === 'function') {
      window.reportError({
        error,
        componentStack: errorInfo.componentStack,
        errorBoundary: true,
        timestamp: new Date().toISOString(),
      })
    } else {
      // Fallback to console for older environments
      console.error('Error caught by boundary:', error, errorInfo)
    }
  }

  reset = () => {
    this.setState({ hasError: false, error: null })
  }

  handleReload = () => {
    window.location.reload()
  }

  override render() {
    if (this.state.hasError) {
      // Use custom fallback if provided
      if (this.props.fallback && this.state.error) {
        return this.props.fallback(this.state.error, this.reset)
      }

      // Check if this is a chunk load error (stale deployment)
      if (isChunkLoadError(this.state.error)) {
        return (
          <div className="flex min-h-[400px] flex-col items-center justify-center p-8">
            <ErrorPanel
              variant="update"
              title="App Update Available"
              detail="A new version of the app has been deployed. Please reload the page to get the latest updates."
              action={
                <button
                  onClick={this.handleReload}
                  className={BUTTON_LOOK.blueMdIcon}
                >
                  <RefreshCw className="h-4 w-4" />
                  Reload Page
                </button>
              }
            />
          </div>
        )
      }

      // Default error UI for other errors
      return (
        <div className="flex min-h-[400px] flex-col items-center justify-center p-8">
          <ErrorPanel
            variant="boundary"
            title="Something went wrong"
            detail={this.state.error?.message ?? 'An unexpected error occurred'}
            action={
              <button
                onClick={this.reset}
                className={BUTTON_LOOK.redMdRounded}
              >
                Try again
              </button>
            }
          />
        </div>
      )
    }

    return this.props.children
  }
}
