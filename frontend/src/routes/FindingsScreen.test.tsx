import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { FindingsScreen } from './FindingsScreen'
import type { Finding } from '../api/types'

const FINDINGS: Finding[] = [
  { id: 'a', title: 'RCE in upload', severity: 'critical', status: 'open', tags: ['web'] },
  { id: 'b', title: 'Reflected XSS', severity: 'medium', status: 'confirmed', tags: [] },
  { id: 'c', title: 'Verbose header', severity: 'low', status: 'open', tags: [] },
]

function mockFetch(findings: Finding[]) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/findings')) {
        return new Response(JSON.stringify({ findings }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      // PATCH a finding: echo back the merged status so the chip can advance.
      if (init?.method === 'PATCH') {
        const fid = url.split('/').pop()!
        const patch = JSON.parse(String(init.body))
        const merged = { ...findings.find((f) => f.id === fid), ...patch }
        return new Response(JSON.stringify(merged), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    },
  )
}

function renderScreen() {
  return render(
    <MemoryRouter initialEntries={['/runs/trial-1/findings']}>
      <Routes>
        <Route path="/runs/:id/findings" element={<FindingsScreen />} />
      </Routes>
    </MemoryRouter>,
  )
}

// Mock fetch that also serves the run detail (for the header subtitle).
function mockFetchWithDetail(findings: Finding[], detail: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/findings')) {
        return new Response(JSON.stringify({ findings }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (/\/runs\/[^/]+$/.test(url)) {
        if (detail == null) {
          return new Response('{"detail":"not found"}', {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify(detail), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    },
  )
}

describe('FindingsScreen (PP-06)', () => {
  it('shows severity counts and filters by status', async () => {
    mockFetch(FINDINGS)
    const user = userEvent.setup()
    renderScreen()

    // severity summary cards reflect the list
    const critical = await screen.findByText('critical')
    expect(within(critical.closest('.sev-card')!).getByText('1')).toBeInTheDocument()

    await waitFor(() => expect(screen.getByText('RCE in upload')).toBeInTheDocument())
    expect(screen.getByText('Reflected XSS')).toBeInTheDocument()

    // filter to Confirmed → only the confirmed finding remains
    await user.click(screen.getByRole('button', { name: /^confirmed$/i }))
    expect(screen.queryByText('RCE in upload')).not.toBeInTheDocument()
    expect(screen.getByText('Reflected XSS')).toBeInTheDocument()
  })
})

describe('FindingsScreen loading state (SENT-37)', () => {
  it('does not flash zero counts or the empty-state before findings load', async () => {
    let release: (v: Finding[]) => void = () => {}
    const gate = new Promise<Finding[]>((r) => {
      release = r
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/findings')) {
        const data = await gate
        return new Response(JSON.stringify({ findings: data }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    })
    renderScreen()

    // While loading: skeletons instead of fake "0"s, and no misleading empty-state.
    expect(document.querySelector('.skel-num')).not.toBeNull()
    expect(screen.queryByText(/no findings match this filter/i)).not.toBeInTheDocument()

    // Once the (empty) list resolves, the empty-state is allowed to show.
    release([])
    await waitFor(() =>
      expect(screen.getByText(/no findings match this filter/i)).toBeInTheDocument(),
    )
    expect(document.querySelector('.skel-num')).toBeNull()
  })
})

describe('FindingsScreen status chip (PP-D12)', () => {
  it('cycles a finding status open → needs-review when the chip is clicked', async () => {
    mockFetch(FINDINGS)
    const user = userEvent.setup()
    renderScreen()

    const title = await screen.findByText('RCE in upload')
    const card = title.closest('.finding-card') as HTMLElement
    // The open finding's status chip reads "open"; clicking advances it.
    await user.click(within(card).getByText('open', { selector: '.status-chip' }))
    await waitFor(() =>
      expect(within(card).getByText('needs review', { selector: '.status-chip' })).toBeInTheDocument(),
    )
  })
})

describe('FindingsScreen header subtitle (PP-D20)', () => {
  it('shows the run name before the session id', async () => {
    mockFetchWithDetail(FINDINGS, { name: 'Lab target — web assessment' })
    renderScreen()

    const sub = await screen.findByText(/Lab target — web assessment · session #trial-/)
    expect(sub).toBeInTheDocument()
  })

  it('falls back to goal then target when name is absent', async () => {
    mockFetchWithDetail(FINDINGS, { name: null, goal: null, target: 'scanme.example' })
    renderScreen()

    const sub = await screen.findByText(/scanme\.example · session #trial-/)
    expect(sub).toBeInTheDocument()
  })

  it('shows only the session id when the run detail is unavailable', async () => {
    mockFetchWithDetail(FINDINGS, null)
    renderScreen()

    // findings still render, proving the screen loaded
    await screen.findByText('RCE in upload')
    const sub = screen.getByText(/^session #trial-/)
    expect(sub.textContent).toBe('session #trial-')
  })
})

describe('FindingsScreen delete (PP-10)', () => {
  it('removes a finding from the list after Remove', async () => {
    mockFetch(FINDINGS)
    const user = userEvent.setup()
    renderScreen()

    const title = await screen.findByText('RCE in upload')
    await user.click(title) // expand
    await user.click(screen.getByRole('button', { name: /remove rce in upload/i }))
    expect(screen.queryByText('RCE in upload')).not.toBeInTheDocument()
  })
})
