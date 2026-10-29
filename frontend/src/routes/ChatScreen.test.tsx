import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ChatScreen } from './ChatScreen'
import type { RunDetail } from '../api/types'

const DETAIL: Partial<RunDetail> = {
  run_id: 'trial-1',
  name: 'HTB box',
  status: 'running',
  model: 'opus',
  tasks: [
    { task_id: 't1', kind: 'recon', status: 'done', target: null, objective: 'Scan ports' },
    { task_id: 't2', kind: 'exploit', status: 'pending', target: null, objective: 'Get shell' },
  ],
  attempts: [],
  observations: [],
}

function mockFetch() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    const json = (o: unknown) =>
      new Response(JSON.stringify(o), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    if (url.includes('/control')) return json({ items: [], pending: [] })
    if (url.match(/\/runs\/[^/]+$/)) return json(DETAIL)
    return json({})
  })
}

describe('ChatScreen (PP-02)', () => {
  it('renders the agent run header and the engagement plan tree', async () => {
    mockFetch()
    render(
      <MemoryRouter initialEntries={['/runs/trial-1']}>
        <Routes>
          <Route path="/runs/:id" element={<ChatScreen />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByText('AGENT MODE')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Scan ports')).toBeInTheDocument())
    expect(screen.getByText('Get shell')).toBeInTheDocument()
    // Pause is enabled while running
    expect(screen.getByRole('button', { name: /pause run/i })).toBeEnabled()
  })

  it('shows the advisory deny-rule hint on a pending approval card (PP-17)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      const json = (o: unknown) =>
        new Response(JSON.stringify(o), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      if (url.includes('/control')) {
        const item = {
          id: 'cmd-1',
          type: 'approval',
          command: 'rm -rf /tmp/x',
          ts: 0,
          status: 'pending',
          resolved: false,
          decision: null,
          rule_hint: { match: 'deny', rule: 'rm -rf*' },
        }
        return json({ items: [item], pending: [item] })
      }
      if (url.match(/\/runs\/[^/]+$/)) return json(DETAIL)
      return json({})
    })
    render(
      <MemoryRouter initialEntries={['/runs/trial-1']}>
        <Routes>
          <Route path="/runs/:id" element={<ChatScreen />} />
        </Routes>
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByText(/Flagged by deny rule/i)).toBeInTheDocument())
    expect(screen.getByText('rm -rf*')).toBeInTheDocument()
    // The approval buttons are still shown — advisory only, no auto-action.
    expect(screen.getByRole('button', { name: /approve & run/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^deny$/i })).toBeInTheDocument()
  })

  it('shows the empty state when no run is selected', () => {
    mockFetch()
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ChatScreen />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: /new engagement/i })).toBeInTheDocument()
  })
})
