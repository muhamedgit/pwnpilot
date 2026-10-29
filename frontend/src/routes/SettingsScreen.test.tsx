import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { SettingsScreen } from './SettingsScreen'
import type { Settings } from '../api/types'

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
}

function mockFetch(s: Settings) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify(s), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
}

function renderScreen() {
  return render(
    <MemoryRouter>
      <SettingsScreen />
    </MemoryRouter>,
  )
}

describe('SettingsScreen (PP-D14)', () => {
  it('is a standalone page with a Back header and PwnPilot logo', () => {
    mockFetch(SETTINGS)
    renderScreen()
    expect(screen.getByRole('link', { name: /back/i })).toBeInTheDocument()
    expect(screen.getByText('PwnPilot')).toBeInTheDocument()
  })

  it('shows the four settings-nav sections with Providers active by default', () => {
    mockFetch(SETTINGS)
    renderScreen()
    const nav = screen.getByRole('navigation', { name: /settings sections/i })
    for (const label of ['Providers', 'Agent behavior', 'Safety & scope', 'Appearance']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: 'Providers' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(nav).toBeInTheDocument()
  })

  it('preserves the Providers logic: agentic auth status and legacy masked keys', async () => {
    mockFetch(SETTINGS)
    const user = userEvent.setup()
    renderScreen()

    // Providers is the default section: agentic auth status surfaces.
    await waitFor(() => expect(screen.getByText('Authenticated')).toBeInTheDocument())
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

    await waitFor(() => expect(screen.getByText('Authenticated')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Appearance' }))
    expect(screen.getByRole('button', { name: 'Appearance' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    // Stub placeholder is shown; Providers content is gone.
    expect(screen.getByText(/coming soon/i)).toBeInTheDocument()
    expect(screen.queryByText('Authenticated')).not.toBeInTheDocument()
  })
})
