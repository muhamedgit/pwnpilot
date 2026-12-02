import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { SettingsScreen } from './SettingsScreen'
import type { AppConfig, Settings, SmokeTestResult } from '../api/types'

const SETTINGS: Settings = {
  reasoning_model: 'gpt-4o',
  parsing_model: null,
  providers: {
    openai: { set: true, masked: '••••7890' },
    anthropic: { set: false, masked: null },
    gemini: { set: false, masked: null },
    deepseek: { set: false, masked: null },
    ollama: { set: false, masked: null },
  },
  auth: { claude: true, codex: false },
  local: { reachable: false, base_url: 'http://127.0.0.1:11434/v1', model: '' },
}

const CONFIG: AppConfig = {
  control: 'approval',
  backend: 'claude',
  model: 'opus',
  effort: 'high',
  executor_max_turns: 20,
  max_decisions: 120,
  require_authorization: true,
  out_of_scope: '10.0.0.0/8',
  allow_rules: ['nmap *'],
  deny_rules: ['rm -rf *'],
  noisy_rules: ['*masscan*'],
  local_base_url: 'http://127.0.0.1:11434/v1',
  local_model: '',
  chat_system_prompt: '',
  chat_direct_mode: false,
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

// Blanket mock: every call resolves to the Settings payload. Fine for PP-D14
// shell tests and the agentic/legacy static rendering.
function mockFetch(s: Settings) {
  // fresh Response per call so multiple mounts' fetches don't reuse one body
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(s))
}

// URL-routing mock for sections that also hit /config and /smoke-test.
function mockApi(opts: {
  settings?: Settings
  config?: AppConfig
  smoke?: SmokeTestResult
  onConfigPut?: (body: unknown) => void
}) {
  const settings = opts.settings ?? SETTINGS
  const config = opts.config ?? CONFIG
  const smoke = opts.smoke ?? { ok: true, latency_ms: 42, detail: 'reachable' }
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : (input as Request).url ?? String(input)
    if (url.includes('/smoke-test')) return json(smoke)
    if (url.endsWith('/api/config')) {
      if (init?.method === 'PUT' && opts.onConfigPut) {
        opts.onConfigPut(JSON.parse(String(init.body)))
      }
      return json(config)
    }
    return json(settings)
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  try {
    localStorage.clear()
  } catch {
    /* ignore */
  }
  const el = document.documentElement
  delete el.dataset.density
  delete el.dataset.monoSize
  delete el.dataset.reduceMotion
})

function renderScreen() {
  return render(
    <MemoryRouter>
      <SettingsScreen />
    </MemoryRouter>,
  )
}

describe('SettingsScreen (PP-D14)', () => {
  it('is a standalone page with a Back header and PwnPilot logo', async () => {
    mockFetch(SETTINGS)
    renderScreen()
    expect(screen.getByRole('link', { name: /back/i })).toBeInTheDocument()
    expect(screen.getByText('PwnPilot')).toBeInTheDocument()
    // let async settings/config/local loads settle to avoid act() warnings
    await screen.findByRole('heading', { name: /local models/i })
  })

  it('shows the four settings-nav sections with Providers active by default', async () => {
    mockFetch(SETTINGS)
    renderScreen()
    const nav = screen.getByRole('navigation', { name: /settings sections/i })
    for (const label of ['Providers', 'Agent behavior', 'Safety & scope', 'Chat', 'Appearance']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: 'Providers' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(nav).toBeInTheDocument()
    await screen.findByRole('heading', { name: /local models/i })
  })

  it('preserves the Providers logic: agentic auth status and legacy masked keys', async () => {
    mockFetch(SETTINGS)
    const user = userEvent.setup()
    renderScreen()

    // Providers is the default section: agentic auth status surfaces.
    await waitFor(() => expect(screen.getByText('CLI authenticated')).toBeInTheDocument())
    expect(screen.getByText('Not authenticated')).toBeInTheDocument()

    // switch to Legacy: masked key surfaces, never a plaintext secret
    await user.click(screen.getByRole('tab', { name: /legacy/i }))
    const openaiInput = screen.getByLabelText(/openai/i) as HTMLInputElement
    expect(openaiInput.placeholder).toContain('••••7890')
    expect(openaiInput.value).toBe('') // entered secrets start empty
  })

  it('switches the content region to a stubbed section via the nav', async () => {
    mockFetch(SETTINGS)
    const user = userEvent.setup()
    renderScreen()

    await waitFor(() => expect(screen.getByText('CLI authenticated')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Safety & scope' }))
    expect(screen.getByRole('button', { name: 'Safety & scope' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    // The Safety heading is shown; Providers content is gone.
    expect(screen.getByRole('heading', { name: /safety & scope/i })).toBeInTheDocument()
    expect(screen.queryByText('CLI authenticated')).not.toBeInTheDocument()
  })
})

describe('Providers section (PP-D15)', () => {
  it('renders the agentic backend cards with BACKEND tag, model selector, and auth line', async () => {
    mockApi({})
    renderScreen()

    await waitFor(() => expect(screen.getByText('CLI authenticated')).toBeInTheDocument())
    // Claude card: mono BACKEND tag + a model <select>
    expect(screen.getByText('BACKEND=claude')).toBeInTheDocument()
    expect(screen.getByText('BACKEND=codex')).toBeInTheDocument()
    const claudeModel = screen.getByLabelText(/claude code model/i) as HTMLSelectElement
    expect(Array.from(claudeModel.options).map((o) => o.value)).toContain('opus')
    // Re-run login affordance exists
    expect(screen.getAllByRole('button', { name: /login/i }).length).toBeGreaterThan(0)
  })

  it('runs a per-card agentic smoke-test and shows the result', async () => {
    mockApi({ smoke: { ok: true, latency_ms: 88, detail: 'claude CLI reachable' } })
    const user = userEvent.setup()
    renderScreen()

    await waitFor(() => expect(screen.getByText('CLI authenticated')).toBeInTheDocument())
    const smokeButtons = screen.getAllByRole('button', { name: /smoke-test/i })
    await user.click(smokeButtons[0])
    await waitFor(() => expect(screen.getByText(/claude CLI reachable/i)).toBeInTheDocument())
  })

  it('selecting an agentic model persists backend+model via config', async () => {
    const puts: unknown[] = []
    mockApi({ onConfigPut: (b) => puts.push(b) })
    const user = userEvent.setup()
    renderScreen()

    await waitFor(() => expect(screen.getByText('CLI authenticated')).toBeInTheDocument())
    const claudeModel = screen.getByLabelText(/claude code model/i)
    await user.selectOptions(claudeModel, 'sonnet')
    await waitFor(() => expect(puts.length).toBeGreaterThan(0))
    expect(puts[0]).toMatchObject({ backend: 'claude', model: 'sonnet' })
  })

  it('legacy tab shows session models, provider status dots, and Ollama host field', async () => {
    mockApi({})
    const user = userEvent.setup()
    renderScreen()

    await waitFor(() => expect(screen.getByText('CLI authenticated')).toBeInTheDocument())
    await user.click(screen.getByRole('tab', { name: /legacy/i }))

    expect(screen.getByText(/session models/i)).toBeInTheDocument()
    // provider env-key labels in the card grid
    expect(screen.getByText('OPENAI_API_KEY')).toBeInTheDocument()
    expect(screen.getByText('OLLAMA_HOST')).toBeInTheDocument()
    // Ollama host is a text field, not a password field
    const ollama = screen.getByLabelText(/ollama/i) as HTMLInputElement
    expect(ollama.type).toBe('text')
    // Save .env present
    expect(screen.getByRole('button', { name: /save \.env/i })).toBeInTheDocument()
  })
})

describe('Agent behavior section (PP-D16)', () => {
  async function openBehavior() {
    const user = userEvent.setup()
    renderScreen()
    await waitFor(() => expect(screen.getByText('CLI authenticated')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Agent behavior' }))
    return user
  }

  it('pre-fills the editable defaults from the config store', async () => {
    mockApi({})
    await openBehavior()
    expect((screen.getByLabelText(/default control/i) as HTMLSelectElement).value).toBe('approval')
    expect((screen.getByLabelText(/default backend/i) as HTMLSelectElement).value).toBe('claude')
    expect((screen.getByLabelText(/executor max turns/i) as HTMLInputElement).value).toBe('20')
    expect((screen.getByLabelText(/max decisions/i) as HTMLInputElement).value).toBe('120')
  })

  it('persists an edited default via PUT /api/config', async () => {
    const puts: Array<Record<string, unknown>> = []
    mockApi({ onConfigPut: (b) => puts.push(b as Record<string, unknown>) })
    const user = await openBehavior()
    await user.selectOptions(screen.getByLabelText(/default control/i), 'ask')
    await waitFor(() => expect(puts.some((p) => p.control === 'ask')).toBe(true))
  })

  it('persists an edited numeric budget via PUT /api/config', async () => {
    const puts: Array<Record<string, unknown>> = []
    mockApi({ onConfigPut: (b) => puts.push(b as Record<string, unknown>) })
    const user = await openBehavior()
    const turns = screen.getByLabelText(/executor max turns/i)
    await user.clear(turns)
    await user.type(turns, '30')
    await user.tab()
    await waitFor(() => expect(puts.some((p) => p.executor_max_turns === 30)).toBe(true))
  })
})

describe('Safety & scope section (PP-D17)', () => {
  async function openSafety() {
    const user = userEvent.setup()
    renderScreen()
    await waitFor(() => expect(screen.getByText('CLI authenticated')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Safety & scope' }))
    return user
  }

  it('reflects require-authorization, out-of-scope, and the existing rules', async () => {
    mockApi({})
    await openSafety()
    expect((screen.getByLabelText(/require authorization/i) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText(/out-of-scope/i) as HTMLTextAreaElement).value).toBe('10.0.0.0/8')
    expect(screen.getByText('nmap *')).toBeInTheDocument()
    expect(screen.getByText('rm -rf *')).toBeInTheDocument()
  })

  it('states the rules are advisory', async () => {
    mockApi({})
    await openSafety()
    expect(screen.getAllByText(/advisory/i).length).toBeGreaterThan(0)
    expect(screen.getByText(/nothing auto-runs or auto-denies/i)).toBeInTheDocument()
  })

  it('links control level to Agent behavior instead of duplicating it (SENT-39)', async () => {
    mockApi({})
    const user = await openSafety()
    // Safety no longer carries its own control-level select…
    expect(screen.queryByLabelText(/default control level/i)).not.toBeInTheDocument()
    // …it points to Agent behavior, where the one select lives.
    await user.click(screen.getByRole('button', { name: /change in agent behavior/i }))
    expect(await screen.findByLabelText(/default control level/i)).toBeInTheDocument()
  })

  it('adds a deny pattern and persists via PUT /api/config', async () => {
    const puts: Array<Record<string, unknown>> = []
    mockApi({ onConfigPut: (b) => puts.push(b as Record<string, unknown>) })
    const user = await openSafety()
    await user.type(screen.getByLabelText(/new deny pattern/i), 'curl *')
    await user.click(screen.getByRole('button', { name: /add deny/i }))
    await waitFor(() =>
      expect(
        puts.some(
          (p) =>
            Array.isArray(p.deny_rules) &&
            (p.deny_rules as string[]).includes('curl *') &&
            (p.deny_rules as string[]).includes('rm -rf *'),
        ),
      ).toBe(true),
    )
  })

  it('removes an allow pattern and persists via PUT /api/config', async () => {
    const puts: Array<Record<string, unknown>> = []
    mockApi({ onConfigPut: (b) => puts.push(b as Record<string, unknown>) })
    const user = await openSafety()
    await user.click(screen.getByRole('button', { name: /remove allow rule nmap/i }))
    await waitFor(() =>
      expect(
        puts.some((p) => Array.isArray(p.allow_rules) && (p.allow_rules as string[]).length === 0),
      ).toBe(true),
    )
  })

  it('toggles require-authorization and persists via PUT /api/config', async () => {
    const puts: Array<Record<string, unknown>> = []
    mockApi({ onConfigPut: (b) => puts.push(b as Record<string, unknown>) })
    const user = await openSafety()
    await user.click(screen.getByLabelText(/require authorization/i))
    await waitFor(() => expect(puts.some((p) => p.require_authorization === false)).toBe(true))
  })
})

describe('Appearance section (PP-D18)', () => {
  async function openAppearance() {
    const user = userEvent.setup()
    renderScreen()
    await waitFor(() => expect(screen.getByText('CLI authenticated')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Appearance' }))
    return user
  }

  it('applies and persists compact density to the root + localStorage (no server call)', async () => {
    mockApi({})
    const user = await openAppearance()
    const before = globalThis.fetch as unknown as ReturnType<typeof vi.fn>
    const callsBefore = before.mock.calls.length

    await user.click(screen.getByLabelText(/compact density/i))

    expect(document.documentElement.dataset.density).toBe('compact')
    expect(JSON.parse(localStorage.getItem('pwnpilot.appearance') as string).density).toBe(
      'compact',
    )
    // No network call fired by an appearance change.
    expect(before.mock.calls.length).toBe(callsBefore)
  })

  it('applies the chosen mono size and reduce-motion to the root', async () => {
    mockApi({})
    const user = await openAppearance()
    await user.selectOptions(screen.getByLabelText(/monospace text size/i), 'lg')
    expect(document.documentElement.dataset.monoSize).toBe('lg')
    await user.click(screen.getByLabelText(/reduce motion/i))
    expect(document.documentElement.dataset.reduceMotion).toBe('on')
  })

  it('restores saved prefs on load', async () => {
    localStorage.setItem(
      'pwnpilot.appearance',
      JSON.stringify({ density: 'compact', monoSize: 'sm', reduceMotion: true }),
    )
    mockApi({})
    await openAppearance()
    expect((screen.getByLabelText(/compact density/i) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText(/monospace text size/i) as HTMLSelectElement).value).toBe('sm')
    expect(document.documentElement.dataset.density).toBe('compact')
  })

  it('renders fine when storage access throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    mockApi({})
    // Should not throw while rendering/navigating.
    await openAppearance()
    expect(screen.getByRole('heading', { name: /appearance/i })).toBeInTheDocument()
  })
})

describe('Chat behavior section (PP-D25)', () => {
  async function openChat() {
    const user = userEvent.setup()
    renderScreen()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Chat' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Chat' }))
    return user
  }

  it('shows the Direct-mode honesty banner', async () => {
    mockApi({})
    await openChat()
    expect(screen.getByRole('heading', { name: /chat behavior/i })).toBeInTheDocument()
    expect(screen.getByText(/relax PwnPilot's operator controls/i)).toBeInTheDocument()
  })

  it('persists the Direct-mode toggle via PUT /api/config', async () => {
    const puts: unknown[] = []
    mockApi({ onConfigPut: (b) => puts.push(b) })
    const user = await openChat()
    await user.click(screen.getByLabelText(/enable direct mode/i))
    await waitFor(() => expect(puts).toContainEqual({ chat_direct_mode: true }))
  })
})

describe('Local models panel (PP-D23)', () => {
  it('renders the Local models card and an offline setup hint', async () => {
    mockApi({})
    renderScreen()
    // Providers is default; the panel renders below the provider content.
    await waitFor(() => expect(screen.getByRole('heading', { name: /local models/i })).toBeInTheDocument())
    expect(screen.getByText(/OpenAI-compatible server/i)).toBeInTheDocument()
  })
})
