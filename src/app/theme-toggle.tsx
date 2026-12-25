'use client'

/** Saved in a cookie so the server draws the right colors first, with no flash. */
export function ThemeToggle() {
  function toggle() {
    const root = document.documentElement
    // With no saved choice the page follows the device.
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
    const next = dark ? 'light' : 'dark'
    root.dataset.theme = next
    document.cookie = `theme=${next}; path=/; max-age=31536000; samesite=lax`
  }
  return (
    <div className="topbar">
      <button type="button" className="quiet" onClick={toggle} aria-label="Switch between light and dark" title="Switch between light and dark">
        {/* CSS shows the one you would switch to: a moon by day, a sun by night. */}
        <svg className="moon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        </svg>
        <svg className="sun" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      </button>
    </div>
  )
}
