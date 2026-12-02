import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const { apiMock, streamChat } = vi.hoisted(() => ({
  apiMock: {
    localStatus: vi.fn(),
    localModels: vi.fn(),
    settings: vi.fn(),
    getConfig: vi.fn(),
    createChat: vi.fn(),
    chat: vi.fn(),
    renameChat: vi.fn(),
    deleteChat: vi.fn(),
  },
  streamChat: vi.fn(),
}))

vi.mock('../api/client', () => ({
  api: apiMock,
  ApiError: class ApiError extends Error {},
  streamChat,
}))

// Imported after the mock is registered.
import { ChatThreadScreen } from './ChatThread'

function renderAt(id = 'chat-1') {
  return render(
    <MemoryRouter initialEntries={[`/chat/${id}`]}>
      <Routes>
        <Route path="/chat/:id" element={<ChatThreadScreen />} />
      </Routes>
    </MemoryRouter>,
  )
}

// Renders the new-chat route (id undefined) alongside the thread route so a
// first send can navigate to the freshly created thread.
function renderNew() {
  return render(
    <MemoryRouter initialEntries={['/chat/new']}>
      <Routes>
        <Route path="/chat/new" element={<ChatThreadScreen />} />
        <Route path="/chat/:id" element={<ChatThreadScreen />} />
      </Routes>
    </MemoryRouter>,
  )
}

const THREAD = {
  id: 'chat-1',
  title: 'Recon chat',
  backend: 'claude',
  model: '',
  created: 0,
  updated: 0,
  messages: [
    { role: 'user', content: 'how do I scan?' },
    { role: 'assistant', content: 'Run:\n```bash\nnmap -sV target\n```' },
  ],
}

describe('ChatThreadScreen (PP-D21)', () => {
  beforeEach(() => {
    streamChat.mockReset()
    apiMock.localModels.mockResolvedValue([])
    apiMock.getConfig.mockResolvedValue({ backend: 'claude', local_model: '' })
    apiMock.localStatus.mockResolvedValue({
      installed: true, running: false, version: null, base_url: 'x', hint: null,
    })
    apiMock.chat.mockResolvedValue(THREAD)
    // The composer's readiness gate polls /api/settings for CLI auth; a stubbed
    // thread is "ready" so the send button isn't disabled.
    apiMock.settings.mockResolvedValue({ auth: { claude: true, codex: true } })
  })

  it('loads a thread and renders markdown with a code block + copy button', async () => {
    renderAt()
    await waitFor(() => expect(screen.getByText('how do I scan?')).toBeInTheDocument())
    expect(screen.getByText('nmap -sV target')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /copy code/i })).toBeInTheDocument()
  })

  it('disables the Local backend option when Ollama is offline', async () => {
    renderAt()
    await waitFor(() => expect(screen.getByText('how do I scan?')).toBeInTheDocument())
    const localOpt = screen.getByRole('option', { name: /local \(offline\)/i }) as HTMLOptionElement
    expect(localOpt.disabled).toBe(true)
  })

  it('sends with the selected backend and persists via streamChat', async () => {
    streamChat.mockImplementation(async (_msgs, _opts, onChunk) => {
      onChunk('done')
    })
    const user = userEvent.setup()
    renderAt()
    await waitFor(() => expect(screen.getByText('how do I scan?')).toBeInTheDocument())

    await user.type(screen.getByPlaceholderText(/ask the model anything/i), 'next step?')
    await user.click(screen.getByRole('button', { name: /^send$/i }))

    await waitFor(() => expect(streamChat).toHaveBeenCalled())
    const [msgs, opts] = streamChat.mock.calls[0]
    expect(msgs[msgs.length - 1]).toEqual({ role: 'user', content: 'next step?' })
    expect(opts).toMatchObject({ backend: 'claude', threadId: 'chat-1' })
  })

  it('shows an error with a retry when the stream fails', async () => {
    streamChat.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    renderAt()
    await waitFor(() => expect(screen.getByText('how do I scan?')).toBeInTheDocument())

    await user.type(screen.getByPlaceholderText(/ask the model anything/i), 'go')
    await user.click(screen.getByRole('button', { name: /^send$/i }))

    await waitFor(() => expect(screen.getByText(/boom/)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
    // the failed user turn is reverted, not left dangling in the transcript
    expect(screen.queryByText('go')).not.toBeInTheDocument()
  })

  it('does not create a thread just by opening New chat (SENT-38)', async () => {
    renderNew()
    await waitFor(() =>
      expect(screen.getByPlaceholderText(/ask the model anything/i)).toBeInTheDocument(),
    )
    await waitFor(() => expect(apiMock.getConfig).toHaveBeenCalled())
    expect(apiMock.createChat).not.toHaveBeenCalled()
  })

  it('creates the thread on the first send, not on visit (SENT-38)', async () => {
    apiMock.createChat.mockResolvedValue({
      id: 'chat-new-1', title: 'New chat', backend: 'claude', model: '', created: 0, updated: 0, messages: [],
    })
    streamChat.mockImplementation(async (_m, _o, onChunk) => onChunk('hi'))
    const user = userEvent.setup()
    renderNew()

    const box = await screen.findByPlaceholderText(/ask the model anything/i)
    await user.type(box, 'hello')
    await waitFor(() => expect(screen.getByRole('button', { name: /^send$/i })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: /^send$/i }))

    await waitFor(() => expect(apiMock.createChat).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(streamChat).toHaveBeenCalled())
    const [, opts] = streamChat.mock.calls[0]
    expect(opts).toMatchObject({ threadId: 'chat-new-1', backend: 'claude' })
  })

  it('prunes the empty thread if the very first send fails (SENT-38)', async () => {
    apiMock.createChat.mockResolvedValue({
      id: 'chat-new-2', title: 'New chat', backend: 'claude', model: '', created: 0, updated: 0, messages: [],
    })
    apiMock.deleteChat.mockResolvedValue(undefined)
    streamChat.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    renderNew()

    const box = await screen.findByPlaceholderText(/ask the model anything/i)
    await user.type(box, 'hello')
    await waitFor(() => expect(screen.getByRole('button', { name: /^send$/i })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: /^send$/i }))

    await waitFor(() => expect(screen.getByText(/boom/)).toBeInTheDocument())
    await waitFor(() => expect(apiMock.deleteChat).toHaveBeenCalledWith('chat-new-2'))
  })

  it('retrying after a failure does not duplicate the user message', async () => {
    streamChat
      .mockRejectedValueOnce(new Error('boom'))
      .mockImplementationOnce(async (_m, _o, onChunk) => onChunk('ok'))
    const user = userEvent.setup()
    renderAt()
    await waitFor(() => expect(screen.getByText('how do I scan?')).toBeInTheDocument())

    await user.type(screen.getByPlaceholderText(/ask the model anything/i), 'go')
    await user.click(screen.getByRole('button', { name: /^send$/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: /retry/i }))
    await waitFor(() => expect(screen.getAllByText('go')).toHaveLength(1))
  })
})
