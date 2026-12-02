import { describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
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
    // Stop is enabled while running
    expect(screen.getByRole('button', { name: /stop run/i })).toBeEnabled()
  })

  it('stops the run only after the operator confirms (SENT-29)', async () => {
    const fetchSpy = mockFetch()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(
      <MemoryRouter initialEntries={['/runs/trial-1']}>
        <Routes>
          <Route path="/runs/:id" element={<ChatScreen />} />
        </Routes>
      </MemoryRouter>,
    )
    const stopBtn = await screen.findByRole('button', { name: /stop run/i })
    const wasStopped = () =>
      fetchSpy.mock.calls.some(
        ([input, init]) =>
          String(input).endsWith('/runs/trial-1/stop') &&
          (init as RequestInit | undefined)?.method === 'POST',
      )

    // Declined confirmation: the run is NOT stopped.
    await userEvent.click(stopBtn)
    expect(confirmSpy).toHaveBeenCalled()
    expect(wasStopped()).toBe(false)

    // Confirmed: the stop endpoint is called.
    confirmSpy.mockReturnValue(true)
    await userEvent.click(stopBtn)
    await waitFor(() => expect(wasStopped()).toBe(true))

    confirmSpy.mockRestore()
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

  function mockApprovalFetch() {
    const posts: Array<{ url: string; body: Record<string, unknown> }> = []
    const item = {
      id: 'cmd-1',
      type: 'approval',
      command: 'nmap -sV 10.10.10.5',
      description: 'service scan',
      ts: 0,
      status: 'pending',
      resolved: false,
      decision: null,
    }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const json = (o: unknown) =>
        new Response(JSON.stringify(o), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      if (init?.method === 'POST' && url.includes('/control/')) {
        posts.push({ url, body: JSON.parse(String(init.body)) })
        return json({ ok: true, item_id: 'cmd-1' })
      }
      if (url.includes('/control')) return json({ items: [item], pending: [item] })
      if (url.match(/\/runs\/[^/]+$/)) return json(DETAIL)
      return json({})
    })
    return posts
  }

  it('approves an operator-edited command (SENT-30)', async () => {
    const posts = mockApprovalFetch()
    render(
      <MemoryRouter initialEntries={['/runs/trial-1']}>
        <Routes>
          <Route path="/runs/:id" element={<ChatScreen />} />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByRole('button', { name: /approve & run/i })
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }))
    const box = screen.getByRole('textbox', { name: /edit command/i })
    await userEvent.clear(box)
    await userEvent.type(box, 'nmap -sV -T2 10.10.10.5')
    await userEvent.click(screen.getByRole('button', { name: /approve edited/i }))

    await waitFor(() => expect(posts.length).toBeGreaterThan(0))
    expect(posts[0].body).toMatchObject({ action: 'approve', command: 'nmap -sV -T2 10.10.10.5' })
  })

  it('denies with an operator reason forwarded to the agent (SENT-30)', async () => {
    const posts = mockApprovalFetch()
    render(
      <MemoryRouter initialEntries={['/runs/trial-1']}>
        <Routes>
          <Route path="/runs/:id" element={<ChatScreen />} />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByRole('button', { name: /^deny$/i })
    await userEvent.click(screen.getByRole('button', { name: /^deny$/i }))
    await userEvent.type(screen.getByRole('textbox', { name: /deny reason/i }), 'out of scope')
    await userEvent.click(screen.getByRole('button', { name: /confirm deny/i }))

    await waitFor(() => expect(posts.length).toBeGreaterThan(0))
    expect(posts[0].body).toMatchObject({ action: 'deny', note: 'out of scope' })
  })

  it('shows pending cards as inert once the run has ended (SENT-31)', async () => {
    const approval = {
      id: 'cmd-1',
      type: 'approval',
      command: 'nmap -sV 10.10.10.5',
      ts: 0,
      status: 'pending',
      resolved: false,
      decision: null,
    }
    const question = {
      id: 'q-1',
      type: 'question',
      question: 'Which subnet should I focus on?',
      ts: 0,
      status: 'pending',
      resolved: false,
      decision: null,
    }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      const json = (o: unknown) =>
        new Response(JSON.stringify(o), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      if (url.includes('/control')) return json({ items: [approval, question], pending: [approval, question] })
      if (url.match(/\/runs\/[^/]+$/)) return json({ ...DETAIL, status: 'completed', alive: false })
      return json({})
    })
    render(
      <MemoryRouter initialEntries={['/runs/trial-1']}>
        <Routes>
          <Route path="/runs/:id" element={<ChatScreen />} />
        </Routes>
      </MemoryRouter>,
    )
    // The command is still visible for context, but there is nothing to act on.
    await waitFor(() => expect(screen.getAllByText(/Not answered — run ended/i).length).toBeGreaterThan(0))
    expect(screen.queryByRole('button', { name: /approve & run/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^deny$/i })).not.toBeInTheDocument()
    // The composer answer mode is disabled.
    expect(screen.getByRole('button', { name: /send/i })).toBeDisabled()
    expect(screen.getByPlaceholderText(/this run has ended/i)).toBeDisabled()
    // Stop is also disabled on a run that is no longer running.
    expect(screen.getByRole('button', { name: /stop run/i })).toBeDisabled()
  })

  it('renders agent think text as Markdown in the transcript (SENT-32)', async () => {
    mockFetch()
    // The jsdom setup replaces EventSource with a controllable stub that records
    // its instances (see src/test/setup.ts).
    const ES = globalThis.EventSource as unknown as {
      instances: Array<{ emit: (t: string, d: unknown) => void }>
    }
    render(
      <MemoryRouter initialEntries={['/runs/trial-1']}>
        <Routes>
          <Route path="/runs/:id" element={<ChatScreen />} />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByText('Scan ports')
    // The run stream delivers a think event containing Markdown.
    const es = ES.instances.at(-1)!
    await act(async () => {
      es.emit('message', {
        kind: 'think',
        text: 'Found **CVE-2021-41773** via `curl`:\n\n- check /cgi-bin\n- try path traversal',
      })
    })
    // Bold, inline code and list items render as elements, not literal syntax.
    const bold = await screen.findByText('CVE-2021-41773')
    expect(bold.tagName).toBe('STRONG')
    expect(screen.getByText('curl').tagName).toBe('CODE')
    expect(screen.getByText('check /cgi-bin').closest('li')).not.toBeNull()
    expect(screen.queryByText(/\*\*CVE-2021-41773\*\*/)).not.toBeInTheDocument()
  })

  it('shows a skeleton header, not a fake model, before the run detail loads (SENT-37)', async () => {
    let release: (d: unknown) => void = () => {}
    const gate = new Promise<unknown>((r) => {
      release = r
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      const json = (o: unknown) =>
        new Response(JSON.stringify(o), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      if (url.endsWith('/findings')) return json({ findings: [] })
      if (url.includes('/control')) return json({ items: [], pending: [] })
      if (url.match(/\/runs\/[^/]+$/)) return json(await gate)
      return json({})
    })
    render(
      <MemoryRouter initialEntries={['/runs/trial-1']}>
        <Routes>
          <Route path="/runs/:id" element={<ChatScreen />} />
        </Routes>
      </MemoryRouter>,
    )
    // Before detail arrives: a skeleton stands in, and the old hard-coded
    // 'claude-sonnet' chip is gone.
    expect(document.querySelector('.skel-title')).not.toBeNull()
    expect(screen.queryByText('claude-sonnet')).not.toBeInTheDocument()

    // Once detail loads, the real model chip appears.
    release(DETAIL)
    expect(await screen.findByText('opus')).toBeInTheDocument()
    expect(document.querySelector('.skel-title')).toBeNull()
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
