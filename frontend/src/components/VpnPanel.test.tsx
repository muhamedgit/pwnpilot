import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { VpnPanel } from './VpnPanel'
import type { VpnReach, VpnStatus } from '../api/types'

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mockVpn(opts: {
  status: VpnStatus
  configs: string[]
  onConnect?: (body: unknown) => void
  onDisconnect?: () => void
  onReach?: (body: unknown) => void
  reach?: VpnReach
}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : ((input as Request).url ?? String(input))
    if (url.endsWith('/api/vpn/status')) return json(opts.status)
    if (url.endsWith('/api/vpn/configs')) return json({ configs: opts.configs })
    if (url.endsWith('/api/vpn/connect')) {
      if (init?.body) opts.onConnect?.(JSON.parse(String(init.body)))
      return json({ ok: true })
    }
    if (url.endsWith('/api/vpn/disconnect')) {
      opts.onDisconnect?.()
      return json({ ok: true })
    }
    if (url.endsWith('/api/vpn/reachable')) {
      if (init?.body) opts.onReach?.(JSON.parse(String(init.body)))
      return json(
        opts.reach ?? {
          reachable: true,
          host: '10.10.10.5',
          port: 80,
          method: 'tcp',
          latency_ms: 12.3,
          detail: 'reachable',
        },
      )
    }
    return json({ ok: true })
  })
}

const DISCONNECTED: VpnStatus = {
  installed: true,
  sudo_ready: true,
  connected: false,
  config: null,
  tun_ip: null,
  iface: 'tun0',
  since: null,
  log_tail: [],
}
const CONNECTED: VpnStatus = {
  installed: true,
  sudo_ready: true,
  connected: true,
  config: 'thm.ovpn',
  tun_ip: '10.8.0.5',
  iface: 'tun0',
  since: 1000,
  log_tail: [],
}

afterEach(() => vi.restoreAllMocks())

describe('VpnPanel', () => {
  it('shows disconnected and lists saved profiles', async () => {
    mockVpn({ status: DISCONNECTED, configs: ['thm.ovpn', 'htb.ovpn'] })
    render(<VpnPanel />)
    await waitFor(() => expect(screen.getByText('Disconnected')).toBeInTheDocument())
    expect(screen.getByText('thm.ovpn')).toBeInTheDocument()
    expect(screen.getByText('htb.ovpn')).toBeInTheDocument()
  })

  it('shows the setup banner when OpenVPN is not installed', async () => {
    mockVpn({ status: { ...DISCONNECTED, installed: false }, configs: [] })
    render(<VpnPanel />)
    await waitFor(() => expect(screen.getByText(/OpenVPN isn't installed/i)).toBeInTheDocument())
  })

  it('shows the setup banner and disables Connect when the sudo rule is missing (SENT-35)', async () => {
    // openvpn is installed but vpn-setup.sh was never run → Connect must not fire.
    mockVpn({ status: { ...DISCONNECTED, sudo_ready: false }, configs: ['thm.ovpn'] })
    render(<VpnPanel />)
    await waitFor(() => expect(screen.getByText(/one-time setup/i)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /connect/i })).toBeDisabled()
  })

  it('connects a selected profile', async () => {
    const onConnect = vi.fn()
    mockVpn({ status: DISCONNECTED, configs: ['thm.ovpn'], onConnect })
    render(<VpnPanel />)
    await waitFor(() => screen.getByText('thm.ovpn'))
    await userEvent.click(screen.getByRole('button', { name: /connect/i }))
    await waitFor(() => expect(onConnect).toHaveBeenCalledWith({ name: 'thm.ovpn' }))
  })

  it('shows the lab IP and a disconnect control when connected', async () => {
    const onDisconnect = vi.fn()
    mockVpn({ status: CONNECTED, configs: ['thm.ovpn'], onDisconnect })
    render(<VpnPanel />)
    await waitFor(() => expect(screen.getByText('10.8.0.5')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /disconnect/i }))
    await waitFor(() => expect(onDisconnect).toHaveBeenCalled())
  })

  it('hides the reachability check when disconnected', async () => {
    mockVpn({ status: DISCONNECTED, configs: [] })
    render(<VpnPanel />)
    await waitFor(() => expect(screen.getByText('Disconnected')).toBeInTheDocument())
    expect(screen.queryByLabelText(/target host/i)).not.toBeInTheDocument()
  })

  it('probes a target through the tunnel when connected', async () => {
    const onReach = vi.fn()
    mockVpn({
      status: CONNECTED,
      configs: ['thm.ovpn'],
      onReach,
      reach: {
        reachable: true,
        host: '10.10.10.5',
        port: 80,
        method: 'tcp',
        latency_ms: 9.5,
        detail: 'reachable',
      },
    })
    render(<VpnPanel />)
    await waitFor(() => expect(screen.getByLabelText(/target host/i)).toBeInTheDocument())
    await userEvent.type(screen.getByLabelText(/target host/i), '10.10.10.5')
    await userEvent.type(screen.getByLabelText(/target port/i), '80')
    await userEvent.click(screen.getByRole('button', { name: /test/i }))
    await waitFor(() => expect(onReach).toHaveBeenCalledWith({ host: '10.10.10.5', port: 80 }))
    await waitFor(() => expect(screen.getByText(/\(tcp\)/)).toBeInTheDocument())
  })
})
