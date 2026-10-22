import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import type { RunSummary } from '../api/types'

const RUNS: Partial<RunSummary>[] = [
  { run_id: 'r1', status: 'running', name: 'HTB — Lab box', target: '10.10.10.10' },
  { run_id: 'r2', status: 'completed', name: 'Acme web app', target: 'app.example.test' },
]

function mockRuns(runs: Partial<RunSummary>[]) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ runs }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
}

describe('Sidebar (PP-D02)', () => {
  it('shows the logo, version badge and session list', async () => {
    mockRuns(RUNS)
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    )
    expect(screen.getByText('PwnPilot')).toBeInTheDocument()
    expect(screen.getByText('v1.0')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('HTB — Lab box')).toBeInTheDocument())
    expect(screen.getByText('Acme web app')).toBeInTheDocument()
  })

  it('filters the session list from the search box', async () => {
    mockRuns(RUNS)
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByText('HTB — Lab box')).toBeInTheDocument())

    await user.type(screen.getByRole('searchbox', { name: /search sessions/i }), 'acme')
    expect(screen.queryByText('HTB — Lab box')).not.toBeInTheDocument()
    expect(screen.getByText('Acme web app')).toBeInTheDocument()
  })
})
