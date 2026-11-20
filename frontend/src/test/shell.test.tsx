import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AppRoutes } from '../AppRoutes'

// The sidebar polls /api/runs on mount; stub fetch so the shell renders offline.
function stubRuns() {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ runs: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
}

describe('app shell', () => {
  it('renders the shared shell nav (new-engagement + settings links) on the home route', async () => {
    stubRuns()
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    )
    // scope to the sidebar — the home screen also renders its own nav links
    const sidebar = screen.getByRole('complementary')
    expect(within(sidebar).getByRole('link', { name: /new engagement/i })).toBeInTheDocument()
    expect(within(sidebar).getByRole('link', { name: /settings/i })).toBeInTheDocument()
  })

  it('routes /settings to the settings screen', async () => {
    stubRuns()
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <AppRoutes />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: /settings/i })).toBeInTheDocument()
    // let the Settings async loads settle so no update fires outside act()
    await screen.findByRole('heading', { name: /local models/i })
  })
})
