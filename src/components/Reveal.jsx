import { useEffect, useRef, useState } from 'react'
import { GradeBadge, PosChip, TeamLogo, teamName } from './ui'
import { playRevealBeat, playRevealDrone, playRevealSlam } from '../lib/sounds'

// Suspense reveal for the first 10 picks, paced like the franchise hub's Inferno opening:
// a rising drone, three heavy beats (overall pick, position, grade), then the player slams in with the horn.
const BEATS = [650, 1700, 2750], T_SLAM = 4000, T_CLOSE = 7400
const POS_NAME = { LW: 'Left wing', C: 'Center', RW: 'Right wing', LD: 'Left defense', RD: 'Right defense', G: 'Goaltender' }
const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]) }

export default function RevealOverlay({ room, pick, onDone }) {
  const [beat, setBeat] = useState(-1)
  const [shown, setShown] = useState(false)
  const [shake, setShake] = useState(0)
  const timers = useRef([])
  const slammed = useRef(false)
  const t = room.teamMap.get(pick.team_abbr)
  const p = room.playerMap.get(pick.player_pid)

  const slam = () => {
    if (slammed.current) return
    slammed.current = true
    timers.current.forEach(clearTimeout)
    setShown(true); setShake(3); playRevealSlam()
    timers.current = [setTimeout(onDone, T_CLOSE - T_SLAM)]
  }

  useEffect(() => {
    playRevealDrone(T_SLAM / 1000 + 0.2)
    timers.current = [
      ...BEATS.map((ms, i) => setTimeout(() => { setBeat(i); setShake(i + 1); playRevealBeat() }, ms)),
      setTimeout(slam, T_SLAM),
    ]
    return () => timers.current.forEach(clearTimeout)
  }, [pick.overall]) // eslint-disable-line

  // let each shake play out, then settle
  useEffect(() => { if (!shake) return; const k = setTimeout(() => setShake(0), 420); return () => clearTimeout(k) }, [shake])

  if (!t || !p) return null
  const h = parseInt(p.data.height_in)
  const beats = [`${ordinal(pick.overall)} overall`, POS_NAME[p.pos] || p.pos, null]

  return (
    <div className={`reveal ${shown ? 'phase-show' : 'phase-build'} ${shake ? `shake shake-${shake}` : ''}`}
      style={{ '--tc': t.primary_color, '--tc2': t.secondary_color, '--lvl': shown ? 3 : beat + 1 }}
      onClick={() => (shown ? onDone() : slam())} role="dialog" aria-label="Pick reveal">
      <div className="rv-bg" />
      <div className="rv-stripes" />
      {shown && <div className="rv-lamp" />}
      <div className="rv-inner">
        <div className="rv-kicker">The pick is in</div>
        <div className="rv-logo"><TeamLogo team={t} size={150} /></div>
        <div className="rv-team">{teamName(t)}</div>
        {!shown && (
          <div className="rv-beat" key={beat}>
            {beat < 0 ? <span className="rv-wait">select<span className="dots"><i>.</i><i>.</i><i>.</i></span></span>
              : beat < 2 ? <span>{beats[beat]}</span>
              : <span className="rv-beat-grade">Grade <GradeBadge grade={p.grade} size="lg" /></span>}
          </div>
        )}
        {shown && (
          <div className="rv-player">
            <div className="rv-name"><span>{p.first}</span><b>{p.last}</b></div>
            {p.arch && <div className="rv-arch">{p.arch.name}</div>}
            <div className="rv-meta">
              <PosChip pos={p.pos} />
              <GradeBadge grade={p.grade} size="lg" />
              {p.age && <span>Age {p.age}</span>}
              {h > 0 && <span>{Math.floor(h / 12)}'{h % 12}"</span>}
              {p.data.weight_lb && <span>{p.data.weight_lb} lb</span>}
              {p.data.birthplace && <span>{p.data.birthplace}</span>}
            </div>
          </div>
        )}
        <div className="rv-skip">{shown ? 'Click to continue' : 'Click to skip'}</div>
      </div>
    </div>
  )
}
