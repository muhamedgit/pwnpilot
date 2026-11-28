import { useEffect, useState } from 'react'
import { Outlet } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { MenuIcon } from './icons'

export function Layout() {
  const [open, setOpen] = useState(false)

  // The sidebar is the only way to reach other sessions/chats/settings, so on a
  // phone it opens as an overlay drawer. Escape and the backdrop close it; a tap
  // on any link inside it closes it too (the links navigate away). (SENT-34)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div className={`app-shell${open ? ' drawer-open' : ''}`}>
      <div className="mobile-topbar">
        <button
          type="button"
          className="mobile-menu-btn"
          aria-label="Open menu"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <MenuIcon size={20} />
        </button>
        <span className="sb-mark">&gt;_</span>
        <span className="sb-wordmark">PwnPilot</span>
      </div>
      {open && (
        <button
          type="button"
          className="drawer-backdrop"
          aria-label="Close menu"
          onClick={() => setOpen(false)}
        />
      )}
      {/* display:contents wrapper — closes the drawer when a nav link inside is
          tapped, without adding a box that would disturb the flex layout. */}
      <div
        style={{ display: 'contents' }}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a')) setOpen(false)
        }}
      >
        <Sidebar />
      </div>
      <main className="content">
        <Outlet />
      </main>
    </div>
  )
}
