import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// EventSource is not implemented in jsdom; provide a controllable stub so
// components that open run streams can mount in tests without a live backend.
class MockEventSource {
  url: string
  listeners: Record<string, ((e: MessageEvent) => void)[]> = {}
  static instances: MockEventSource[] = []
  constructor(url: string) {
    this.url = url
    MockEventSource.instances.push(this)
  }
  addEventListener(type: string, cb: (e: MessageEvent) => void) {
    ;(this.listeners[type] ||= []).push(cb)
  }
  emit(type: string, data: unknown) {
    const e = { data: JSON.stringify(data) } as MessageEvent
    for (const cb of this.listeners[type] || []) cb(e)
  }
  close() {}
}
// @ts-expect-error assigning a stub onto the test global
globalThis.EventSource = MockEventSource
