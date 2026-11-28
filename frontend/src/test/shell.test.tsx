import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

  it('opens the sidebar as a drawer and closes it from the backdrop/Esc (SENT-34)', async () => {
    stubRuns()
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    )
    const shell = container.querySelector('.app-shell') as HTMLElement
    const menu = screen.getByRole('button', { name: /open menu/i })

    // Closed initially.
    expect(shell.className).not.toContain('drawer-open')
    expect(screen.queryByRole('button', { name: /close menu/i })).not.toBeInTheDocument()

    // Open → the drawer state and backdrop appear.
    await userEvent.click(menu)
    expect(shell.className).toContain('drawer-open')
    const backdrop = screen.getByRole('button', { name: /close menu/i })

    // Backdrop closes it.
    await userEvent.click(backdrop)
    expect(shell.className).not.toContain('drawer-open')

    // Re-open, then Escape closes it.
    await userEvent.click(menu)
    expect(shell.className).toContain('drawer-open')
    await userEvent.keyboard('{Escape}')
    expect(shell.className).not.toContain('drawer-open')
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
