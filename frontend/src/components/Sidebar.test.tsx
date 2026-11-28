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

const CHATS = [
  { id: 'chat-1', title: 'Recon notes', backend: 'local', model: 'qwen2.5-coder:7b', updated: 2, messages: 4 },
  { id: 'chat-2', title: 'Payload help', backend: 'claude', model: null, updated: 1, messages: 2 },
]

function mockRunsAndChats(runs: Partial<RunSummary>[], chats: unknown[]) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    const json = (o: unknown) =>
      new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } })
    if (url.includes('/chats')) return json({ chats })
    if (url.includes('/runs')) return json({ runs })
    return json({})
  })
}

describe('Sidebar chats (PP-D22)', () => {
  it('lists persisted chats with a New chat link', async () => {
    mockRunsAndChats(RUNS, CHATS)
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: /new chat/i })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Recon notes')).toBeInTheDocument())
    expect(screen.getByText('Payload help')).toBeInTheDocument()
  })

  it('deletes a chat after confirmation', async () => {
    mockRunsAndChats(RUNS, CHATS)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByText('Recon notes')).toBeInTheDocument())
    const delButtons = screen.getAllByRole('button', { name: /delete chat/i })
    await user.click(delButtons[0])
    await waitFor(() => expect(screen.queryByText('Recon notes')).not.toBeInTheDocument())
  })

  it('filters chats with the search box', async () => {
    mockRunsAndChats(RUNS, CHATS)
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByText('Recon notes')).toBeInTheDocument())
    await user.type(screen.getByRole('searchbox'), 'payload')
    expect(screen.queryByText('Recon notes')).not.toBeInTheDocument()
    expect(screen.getByText('Payload help')).toBeInTheDocument()
  })
})

describe('Sidebar VPN indicator (VPN-05)', () => {
  function mockWithVpn(connected: boolean) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : ((input as Request).url ?? String(input))
      const body = url.endsWith('/api/vpn/status')
        ? {
            installed: true,
            connected,
            config: 'thm.ovpn',
            tun_ip: '10.8.0.5',
            iface: 'tun0',
            since: 1,
            log_tail: [],
          }
        : url.endsWith('/api/chats')
          ? { chats: [] }
          : { runs: [] }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
  }

  it('shows the lab IP when the VPN is connected', async () => {
    mockWithVpn(true)
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByText('10.8.0.5')).toBeInTheDocument())
    expect(screen.getByText('VPN')).toBeInTheDocument()
  })

  it('hides the indicator when the VPN is disconnected', async () => {
    mockWithVpn(false)
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByText(/No sessions or chats yet/i)).toBeInTheDocument())
    expect(screen.queryByText('VPN')).not.toBeInTheDocument()
  })
})
