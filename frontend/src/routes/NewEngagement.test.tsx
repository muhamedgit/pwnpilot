import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { NewEngagement } from './NewEngagement'
import type { AppConfig } from '../api/types'

const CONFIG: AppConfig = {
  control: 'ask',
  backend: 'codex',
  model: 'sonnet-cfg',
  effort: 'medium',
  executor_max_turns: 42,
  max_decisions: 7,
  require_authorization: true,
  out_of_scope: '10.0.0.5, do not touch prod',
  allow_rules: ['nmap *'],
  deny_rules: ['rm -rf *'],
  noisy_rules: ['*nmap *-T4*'],
  local_base_url: 'http://127.0.0.1:11434/v1',
  local_model: '',
  chat_system_prompt: '',
  chat_direct_mode: false,
}

type FetchMock = ReturnType<typeof vi.spyOn>

// Routes /api/config and /api/launch to canned responses. `configFails` makes
// the config fetch error so the component falls back to its hardcoded defaults.
function mockApi(config: AppConfig, opts: { configFails?: boolean } = {}): FetchMock {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.includes('/config')) {
      if (opts.configFails) return new Response('boom', { status: 500 })
      return new Response(JSON.stringify(config), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url.includes('/launch')) {
      return new Response(JSON.stringify({ run_id: 'run-1', pid: 1, control: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as unknown as FetchMock
}

function launchBody(fetchSpy: FetchMock): Record<string, unknown> {
  const call = fetchSpy.mock.calls.find(([input]) => String(input).includes('/launch'))
  if (!call) throw new Error('launch was not called')
  return JSON.parse((call[1] as RequestInit).body as string)
}

function renderForm() {
  return render(
    <MemoryRouter initialEntries={['/new']}>
      <NewEngagement />
    </MemoryRouter>,
  )
}

afterEach(() => vi.restoreAllMocks())

describe('NewEngagement (PP-04)', () => {
  it('disables Start until the authorization box is checked and a target is set', async () => {
    mockApi(CONFIG)
    const user = userEvent.setup()
    renderForm()
    const start = screen.getByRole('button', { name: /start engagement/i })
    expect(start).toBeDisabled()

    await user.type(screen.getByLabelText(/target host/i), '10.10.10.10')
    expect(start).toBeDisabled() // still needs authorization

    await user.click(screen.getByRole('checkbox'))
    expect(start).toBeEnabled()
  })

  it('shows the provider cards in Agent mode and hides them in Legacy mode', async () => {
    mockApi(CONFIG)
    const user = userEvent.setup()
    renderForm()
    expect(screen.getByText('Claude Code')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: /legacy chat/i }))
    expect(screen.queryByText('Claude Code')).not.toBeInTheDocument()
  })
})

describe('NewEngagement config defaults (PP-D19)', () => {
  it('pre-fills the out-of-scope field from the saved config', async () => {
    mockApi(CONFIG)
    renderForm()
    await waitFor(() =>
      expect(screen.getByLabelText(/out of scope/i)).toHaveValue(CONFIG.out_of_scope),
    )
  })

  it('launches with the control, backend and model taken from config', async () => {
    const fetchSpy = mockApi(CONFIG)
    const user = userEvent.setup()
    renderForm()

    // Wait for config to load so the Codex card becomes selected.
    await waitFor(() => expect(screen.getByLabelText(/out of scope/i)).toHaveValue(CONFIG.out_of_scope))

    await user.type(screen.getByLabelText(/target host/i), '10.10.10.10')
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: /start engagement/i }))

    await waitFor(() => {
      const body = launchBody(fetchSpy)
      expect(body.control).toBe('ask')
      expect(body.backend).toBe('codex')
      expect(body.model).toBe('sonnet-cfg')
      // Non-visible agent-behavior defaults are seeded from config too (PP-D16/D17).
      expect(body.effort).toBe('medium')
      expect(body.executor_max_turns).toBe(42)
      expect(body.max_decisions).toBe(7)
    })
  })

  it('no longer renders the Advanced control-level knob', async () => {
    mockApi(CONFIG)
    renderForm()
    await waitFor(() => expect(screen.getByLabelText(/out of scope/i)).toHaveValue(CONFIG.out_of_scope))
    expect(screen.queryByText(/advanced/i)).not.toBeInTheDocument()
    // The control-level <select> was the only combobox on the form.
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('falls back to the hardcoded defaults when the config fetch fails', async () => {
    const fetchSpy = mockApi(CONFIG, { configFails: true })
    const user = userEvent.setup()
    renderForm()

    await user.type(screen.getByLabelText(/target host/i), '10.10.10.10')
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: /start engagement/i }))

    await waitFor(() => {
      const body = launchBody(fetchSpy)
      expect(body.control).toBe('approval')
      expect(body.backend).toBe('claude')
      expect(body.model).toBe('opus')
      // Fallbacks for the non-visible defaults when config is unavailable.
      expect(body.effort).toBe('high')
      expect(body.executor_max_turns).toBe(20)
      expect(body.max_decisions).toBe(120)
    })
  })
})
