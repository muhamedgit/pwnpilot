import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { NewEngagement } from './NewEngagement'

function renderForm() {
  return render(
    <MemoryRouter initialEntries={['/new']}>
      <NewEngagement />
    </MemoryRouter>,
  )
}

describe('NewEngagement (PP-04)', () => {
  it('disables Start until the authorization box is checked and a target is set', async () => {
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
    const user = userEvent.setup()
    renderForm()
    expect(screen.getByText('Claude Code')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: /legacy chat/i }))
    expect(screen.queryByText('Claude Code')).not.toBeInTheDocument()
  })
})
