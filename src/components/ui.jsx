import { createContext, useCallback, useContext, useEffect, useState } from 'react'

export function TeamLogo({ team, size = 32, className = '' }) {
  const [broken, setBroken] = useState(false)
  if (!team) return <div className={`logo-mono ${className}`} style={{ width: size, height: size }} />
  if (team.logoUrl && !broken) {
    return <img className={`team-logo ${className}`} src={team.logoUrl} alt={team.abbr} width={size} height={size} onError={() => setBroken(true)} style={{ width: size, height: size }} />
  }
  return (
    <div className={`logo-mono ${className}`} style={{ width: size, height: size, background: team.primary_color || team.primary, color: team.secondary_color || team.secondary, fontSize: size * 0.32 }}>
      {team.abbr}
    </div>
  )
}

export const teamName = (t) => (t ? `${titleCase(t.city)} ${titleCase(t.nick)}` : '')
export const titleCase = (s = '') =>
  s.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\bSt\b/g, 'St')

export function fmtClock(ms) {
  if (ms == null) return '--:--'
  const s = Math.ceil(ms / 1000)
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  if (d > 0) return `${d}d ${h}h ${String(m).padStart(2, '0')}m`
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  return `${m}:${String(sec).padStart(2, '0')}`
}

export function fmtSeconds(s) {
  if (s < 60) return `${s}s`
  if (s % 3600 === 0) return `${s / 3600}h`
  if (s % 60 === 0) return `${s / 60} min`
  return `${Math.floor(s / 60)}m ${s % 60}s`
}

export function OvrBadge({ ovr, size = 'md' }) {
  const tier = ovr >= 85 ? 'elite' : ovr >= 78 ? 'high' : ovr >= 70 ? 'mid' : 'low'
  return <span className={`ovr ovr-${tier} ovr-${size}`}>{ovr}</span>
}

export function PosChip({ pos }) {
  const g = pos === 'G' ? 'g' : pos === 'LD' || pos === 'RD' ? 'd' : 'f'
  return <span className={`pos pos-${g}`}>{pos}</span>
}

export function Modal({ open, onClose, title, children, wide }) {
  useEffect(() => {
    if (!open) return
    const k = (e) => e.key === 'Escape' && onClose?.()
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

const ToastCtx = createContext(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastHost({ children }) {
  const [items, setItems] = useState([])
  const push = useCallback((msg, kind = 'info') => {
    const id = Math.random()
    setItems((x) => [...x, { id, msg, kind }])
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4200)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {items.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  )
}

export function Brand({ small }) {
  return (
    <a href="/" className={`brand ${small ? 'brand-sm' : ''}`}>
      <svg viewBox="0 0 64 64" width={small ? 26 : 34} height={small ? 26 : 34} aria-hidden>
        <rect width="64" height="64" rx="14" fill="#0e1729" stroke="#24324d" />
        <path d="M14 44 L32 14 L50 44" fill="none" stroke="#5ee1ff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="32" cy="46" r="6" fill="#ff3b4e" />
      </svg>
      <span className="brand-word">BARNBURNERS <b>DRAFT ROOM</b></span>
    </a>
  )
}

// short beep when you're on the clock
let ac
export function beep() {
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)()
    const o = ac.createOscillator(), g = ac.createGain()
    o.type = 'triangle'; o.frequency.value = 880
    g.gain.setValueAtTime(0.0001, ac.currentTime)
    g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.5)
    o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.5)
    const o2 = ac.createOscillator(), g2 = ac.createGain()
    o2.type = 'triangle'; o2.frequency.value = 1320
    g2.gain.setValueAtTime(0.0001, ac.currentTime + 0.18)
    g2.gain.exponentialRampToValueAtTime(0.2, ac.currentTime + 0.2)
    g2.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.7)
    o2.connect(g2).connect(ac.destination); o2.start(ac.currentTime + 0.18); o2.stop(ac.currentTime + 0.7)
  } catch {}
}
