import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi, beforeEach } from 'vitest'

// Cleanup after each test case
afterEach(() => {
  cleanup()
})

// Reset all mocks before each test
beforeEach(() => {
  vi.clearAllMocks()
})

// Mock window.matchMedia
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(), // deprecated
    removeListener: vi.fn(), // deprecated
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
})

// Mock IntersectionObserver
globalThis.IntersectionObserver = class IntersectionObserver {
  readonly root: Element | Document | null = null
  readonly rootMargin: string = ''
  readonly thresholds: readonly number[] = []

  disconnect() {}
  observe() {}
  unobserve() {}
  takeRecords() {
    return []
  }
} as unknown as typeof IntersectionObserver

// jsdom has no layout engine and does not implement scrollIntoView at all, so
// any component that keeps an active row in view throws without this. Stubbed
// globally beside the other layout APIs above; a test that wants to ASSERT on
// it can still reassign its own mock (`LodgingUnitsPanel.test.tsx` does).
Element.prototype.scrollIntoView = vi.fn()

// jsdom has no canvas and no `confirm()`. It returns nothing from both, but also
// prints a "Not implemented" line on every call, which buries real warnings.
// Plain functions, so no mock reset can undo them; a test can still spy.
HTMLCanvasElement.prototype.getContext = () => null
window.confirm = () => false

// jsdom has no Web Animations. Without this, Headless UI installs the same
// empty answer itself and warns about it in every file that opens a transition.
Element.prototype.getAnimations = () => []

// jsdom cannot load another page, and prints a "Not implemented" line when a
// link is clicked. Only that report is dropped: the click still happens as it
// did, and a test can still read `defaultPrevented`.
const { jsdom } = globalThis as unknown as {
  jsdom: { virtualConsole: { emit: (event: string, ...args: unknown[]) => boolean } }
}
const emit = jsdom.virtualConsole.emit.bind(jsdom.virtualConsole)
jsdom.virtualConsole.emit = (event, ...args) =>
  // No `instanceof`: jsdom's Error comes from another realm than this file's.
  (event === 'jsdomError' &&
    (args[0] as Error).message.startsWith('Not implemented: navigation')) ||
  emit(event, ...args)

// Mock ResizeObserver (required for Headless UI components)
globalThis.ResizeObserver = class ResizeObserver {
  disconnect() {}
  observe() {}
  unobserve() {}
}

// Mock fetch globally
globalThis.fetch = vi.fn(() =>
  Promise.resolve({
    ok: true,
    status: 200,
    json: async () => ({}),
    text: async () => '',
    blob: async () => new Blob(),
    headers: new Headers(),
  } as Response)
)

// Mock localStorage for auth
const localStorageMock = {
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
  length: 0,
  key: vi.fn(),
}
Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
})

// Mock console methods to reduce noise in tests
globalThis.console = {
  ...console,
  error: vi.fn(),
  warn: vi.fn(),
  log: vi.fn(),
}
