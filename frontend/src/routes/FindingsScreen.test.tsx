import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { FindingsScreen } from './FindingsScreen'
import type { Finding } from '../api/types'

const FINDINGS: Finding[] = [
  { id: 'a', title: 'RCE in upload', severity: 'critical', status: 'open', tags: ['web'] },
  { id: 'b', title: 'Reflected XSS', severity: 'medium', status: 'confirmed', tags: [] },
  { id: 'c', title: 'Verbose header', severity: 'low', status: 'open', tags: [] },
]

function mockFetch(findings: Finding[]) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/findings')) {
      return new Response(JSON.stringify({ findings }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
}

function renderScreen() {
  return render(
    <MemoryRouter initialEntries={['/runs/trial-1/findings']}>
      <Routes>
        <Route path="/runs/:id/findings" element={<FindingsScreen />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('FindingsScreen (PP-06)', () => {
  it('shows severity counts and filters by status', async () => {
    mockFetch(FINDINGS)
    const user = userEvent.setup()
    renderScreen()

    // severity summary cards reflect the list
    const critical = await screen.findByText('critical')
    expect(within(critical.closest('.sev-card')!).getByText('1')).toBeInTheDocument()

    await waitFor(() => expect(screen.getByText('RCE in upload')).toBeInTheDocument())
    expect(screen.getByText('Reflected XSS')).toBeInTheDocument()

    // filter to Confirmed → only the confirmed finding remains
    await user.click(screen.getByRole('button', { name: /^confirmed$/i }))
    expect(screen.queryByText('RCE in upload')).not.toBeInTheDocument()
    expect(screen.getByText('Reflected XSS')).toBeInTheDocument()
  })
})
