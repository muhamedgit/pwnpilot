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

describe('SettingsScreen (PP-08)', () => {
  it('shows agentic auth status and toggles to legacy provider keys with masked values', async () => {
    mockFetch(SETTINGS)
    const user = userEvent.setup()
    renderScreen()

    // Agentic tab: claude authenticated, codex not
    await waitFor(() => expect(screen.getByText('Authenticated')).toBeInTheDocument())
    expect(screen.getByText('Not authenticated')).toBeInTheDocument()

    // switch to Legacy: masked key surfaces, never a plaintext secret
    await user.click(screen.getByRole('tab', { name: /legacy/i }))
    const openaiInput = screen.getByLabelText(/openai/i) as HTMLInputElement
    expect(openaiInput.placeholder).toContain('••••7890')
    expect(openaiInput.value).toBe('') // entered secrets start empty
  })
})
