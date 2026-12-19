import { useEffect, useState } from 'react'
import { GradeBadge, PosChip, TeamLogo, teamName } from './ui'
import { playDrumroll, playReveal } from '../lib/sounds'

// Suspense reveal for the first 10 picks: "the pick is in" → drumroll → player.
const T_IN = 1300, T_SHOW = 4400, T_CLOSE = 7400

const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]) }

export default function RevealOverlay({ room, pick, onDone }) {
  const [phase, setPhase] = useState('in')
  const t = room.teamMap.get(pick.team_abbr)
  const p = room.playerMap.get(pick.player_pid)

  useEffect(() => {
    const a = setTimeout(() => { setPhase('build'); playDrumroll((T_SHOW - T_IN) / 1000) }, T_IN)
    const b = setTimeout(() => { setPhase('show'); playReveal() }, T_SHOW)
    const c = setTimeout(onDone, T_CLOSE)
    return () => { clearTimeout(a); clearTimeout(b); clearTimeout(c) }
  }, [pick.overall]) // eslint-disable-line

  if (!t || !p) return null
  const h = parseInt(p.data.height_in)
  const skip = () => (phase === 'show' ? onDone() : setPhase('show'))

  return (
    <div className={`reveal phase-${phase}`} style={{ '--tc': t.primary_color, '--tc2': t.secondary_color }} onClick={skip} role="dialog" aria-label="Pick reveal">
      <div className="rv-bg" />
      <div className="rv-stripes" />
      <div className="rv-inner">
        <div className="rv-kicker">{phase === 'in' ? 'The pick is in' : `${ordinal(pick.overall)} overall pick`}</div>
        <div className="rv-logo"><TeamLogo team={t} size={150} /></div>
        <div className="rv-team">{teamName(t)}</div>
        {phase === 'build' && <div className="rv-select">select<span className="dots"><i>.</i><i>.</i><i>.</i></span></div>}
        {phase === 'show' && (
          <div className="rv-player">
            <div className="rv-name"><span>{p.first}</span><b>{p.last}</b></div>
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
        <div className="rv-skip">{phase === 'show' ? 'Click to continue' : 'Click to skip'}</div>
      </div>
    </div>
  )
}
