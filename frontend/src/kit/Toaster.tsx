import type { ReactElement } from 'react'
import { Toaster, ToastBar, toast } from 'react-hot-toast'

/**
 * The app's toaster (capture C1, provisional), moved whole from App.tsx: toast-lodge styles, a left rule per
 * type and a Dismiss button on everything but loading toasts.
 */
export function KitToaster(): ReactElement {
  return (
    <Toaster
      position="top-center"
      gutter={12}
      containerStyle={{
        top: 24,
      }}
      toastOptions={{
        // Base duration increased for better readability
        duration: 6000,
        className: 'toast-lodge',
        style: {
          background: 'hsl(var(--card))',
          color: 'hsl(var(--card-foreground))',
          border: '1px solid hsl(var(--border))',
          borderRadius: '0.75rem',
          padding: '1rem 1.25rem',
          fontSize: '0.9375rem',
          fontWeight: 500,
          lineHeight: 1.5,
          maxWidth: '420px',
          boxShadow:
            '0 4px 24px hsl(var(--shadow-color) / 0.12), 0 2px 8px hsl(var(--shadow-color) / 0.08)',
        },
        success: {
          duration: 5000,
          className: 'toast-lodge toast-lodge-success',
          style: {
            borderLeft: '4px solid hsl(160, 100%, 21%)',
          },
          iconTheme: {
            primary: 'hsl(160, 100%, 21%)',
            secondary: 'hsl(42, 35%, 97%)',
          },
        },
        error: {
          duration: 8000,
          className: 'toast-lodge toast-lodge-error',
          style: {
            borderLeft: '4px solid hsl(0, 72%, 51%)',
          },
          iconTheme: {
            primary: 'hsl(0, 72%, 51%)',
            secondary: 'hsl(0, 0%, 100%)',
          },
        },
        loading: {
          className: 'toast-lodge toast-lodge-info',
          style: {
            borderLeft: '4px solid hsl(42, 92%, 62%)',
          },
        },
      }}
    >
      {(t) => (
        <ToastBar toast={t}>
          {({ icon, message }) => (
            <>
              {icon}
              {message}
              {t.type !== 'loading' && (
                <button
                  onClick={() => toast.dismiss(t.id)}
                  className="ml-1 flex-shrink-0 rounded p-0.5 opacity-40 transition-opacity hover:opacity-100"
                  aria-label="Dismiss"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              )}
            </>
          )}
        </ToastBar>
      )}
    </Toaster>
  )
}
