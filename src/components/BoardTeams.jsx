import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtMoney, gradeFromPct, groupOf } from '../lib/roster'
import { GradeBadge, PosChip, TeamLogo, teamName } from './ui'
import { SCHEMES } from '../lib/archetypes'

export function BoardTab({ room, onOpen, isAdmin, onReassign }) {
  const { draft, picks, teams, teamMap, playerMap } = room
  const curRef = useRef(null)
  useEffect(() => { curRef.current?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }) }, [draft?.current_pick])

  if (!picks.length) {
    // lobby preview: order only
    const order = teams.slice().sort((a, b) => a.order_pos - b.order_pos)
    return (
      <div className="board-empty">
        <p className="muted">The board fills in once the draft starts. First-round order:</p>
        <div className="order-preview">
          {order.map((t, i) => {
            const tm = teamMap.get(t.abbr)
            return <div key={t.abbr} className="op"><span>{i + 1}</span><TeamLogo team={tm} size={28} /><b>{t.abbr}</b></div>
          })}
        </div>
      </div>
    )
  }
  const rounds = Math.max(...picks.map((p) => p.round))
  const n = Math.max(...picks.map((p) => p.pick_in_round))
  // columns follow round-1 slot owners
  const r1 = picks.filter((p) => p.round === 1).sort((a, b) => a.pick_in_round - b.pick_in_round)
  const grid = new Map(picks.map((p) => [`${p.round}:${p.pick_in_round}`, p]))
  const colFor = (pk) => (draft.order_type === 'snake' && pk.round % 2 === 0 ? n - pk.pick_in_round + 1 : pk.pick_in_round)
  const cells = new Map(picks.map((p) => [`${p.round}:${colFor(p)}`, p]))

  return (
    <div className="board-wrap">
      <div className="board" style={{ gridTemplateColumns: `44px repeat(${n}, minmax(118px, 1fr))` }}>
        <div className="bh corner">RD</div>
        {r1.map((pk) => {
          const t = teamMap.get(pk.team_abbr)
          return (
            <div key={pk.overall} className="bh" style={{ '--tc': t?.primary_color }}>
              <TeamLogo team={t} size={26} />
              <b>{t?.abbr}</b>
              <small title={!t?.participant_id && SCHEMES[t?.scheme] ? SCHEMES[t.scheme].desc : ''}>{t?.participant_id ? room.partMap.get(t.participant_id)?.name || 'GM' : SCHEMES[t?.scheme] ? `CPU · ${SCHEMES[t.scheme].name}` : 'CPU'}</small>
            </div>
          )
        })}
        {Array.from({ length: rounds }, (_, ri) => ri + 1).map((r) => (
          <Row key={r} r={r} n={n} cells={cells} room={room} onOpen={onOpen} isAdmin={isAdmin} onReassign={onReassign} curRef={curRef} />
        ))}
      </div>
      {grid.size === 0 && null}
    </div>
  )
}

function Row({ r, n, cells, room, onOpen, isAdmin, onReassign, curRef }) {
  const { draft, teamMap, playerMap } = room
  return (
    <>
      <div className="br">{r}{draft.order_type === 'snake' && <i>{r % 2 ? '→' : '←'}</i>}</div>
      {Array.from({ length: n }, (_, ci) => ci + 1).map((c) => {
        const pk = cells.get(`${r}:${c}`)
        if (!pk) return <div key={c} className="bc void" />
        const t = teamMap.get(pk.team_abbr)
        const p = pk.player_pid != null ? playerMap.get(pk.player_pid) : null
        const isCur = pk.overall === draft.current_pick && draft.status !== 'complete' && !p
        const traded = pk.round > 1 && room.picks.find((x) => x.round === 1 && x.pick_in_round === c)?.team_abbr
        const moved = traded && traded !== pk.team_abbr
        const g = p ? groupOf(p.pos) : null
        return (
          <div key={c} ref={isCur ? curRef : null}
            className={`bc ${p ? `filled g-${g}` : ''} ${isCur ? 'cur' : ''}`}
            style={{ '--tc': t?.primary_color }}
            onClick={() => (p ? onOpen(p.pid) : isAdmin && !p ? onReassign(pk) : null)}
            title={p ? `${p.first} ${p.last}: ${p.arch?.name || ''}` : isAdmin ? 'Click to give this pick to another club' : ''}>
            <div className="bc-top"><span>{pk.overall}</span>{moved && <span className="moved"><TeamLogo team={t} size={14} />{t.abbr}</span>}{pk.auto && <span className="auto" title="Auto-pick">A</span>}</div>
            {p ? (
              <>
                <b className="bc-name">{p.first?.[0]}. {p.last}</b>
                <div className="bc-meta"><PosChip pos={p.pos} /><GradeBadge grade={p.grade} size="xs" /></div>
              </>
            ) : isCur ? <b className="bc-otc">ON THE CLOCK</b> : <span className="bc-open" />}
          </div>
        )
      })}
    </>
  )
}

export function TeamsTab({ room, onOpen, defaultTeam }) {
  const { teams, teamMap, picks, playerMap } = room
  const [sel, setSel] = useState(defaultTeam || teams[0]?.abbr)
  useEffect(() => { if (!sel && teams[0]) setSel(teams[0].abbr) }, [teams, sel])
  const t = teamMap.get(sel)
  const roster = useMemo(() => picks.filter((p) => p.team_abbr === sel && p.player_pid != null).map((pk) => ({ pk, p: playerMap.get(pk.player_pid) })).filter((x) => x.p), [picks, sel, playerMap])
  const grp = (g) => roster.filter((x) => groupOf(x.p.pos) === g).sort((a, b) => b.p.pct - a.p.pct)
  const F = grp('F'), D = grp('D'), G = grp('G')
  const avg = roster.length ? roster.reduce((a, x) => a + x.p.pct, 0) / roster.length : null
  const cap = roster.reduce((a, x) => a + x.p.contract.value, 0)
  const left = picks.filter((p) => p.team_abbr === sel && p.player_pid == null).length
  const gm = t?.participant_id ? room.partMap.get(t.participant_id)?.name : null

  const Section = ({ title, list, need }) => (
    <div className="tsec">
      <div className="tsec-h"><b>{title}</b><span className={list.length >= need ? 'ok' : 'need'}>{list.length}/{need}</span></div>
      {list.map(({ pk, p }) => (
        <div key={p.pid} className="trow" onClick={() => onOpen(p.pid)}>
          <PosChip pos={p.pos} /><b>{p.first} {p.last}<small className="arch-name"> {p.arch?.name}</small></b><span className="dim">{p.age}</span><GradeBadge grade={p.grade} size="sm" /><span className="dim">#{pk.overall}</span>
        </div>
      ))}
      {!list.length && <div className="dim tiny pad-s">None yet</div>}
    </div>
  )

  return (
    <div className="teams-tab">
      <div className="team-pills">
        {teams.map((x) => {
          const tm = teamMap.get(x.abbr)
          const cnt = picks.filter((p) => p.team_abbr === x.abbr && p.player_pid != null).length
          return (
            <button key={x.abbr} className={`team-pill ${sel === x.abbr ? 'on' : ''}`} style={{ '--tc': tm.primary_color }} onClick={() => setSel(x.abbr)}>
              <TeamLogo team={tm} size={22} /><b>{x.abbr}</b><span>{cnt}</span>
            </button>
          )
        })}
      </div>
      {t && (
        <div className="team-view">
          <div className="team-hero" style={{ '--tc': t.primary_color, '--tc2': t.secondary_color }}>
            <TeamLogo team={t} size={72} />
            <div>
              <h2>{teamName(t)}</h2>
              <p>{gm ? `GM: ${gm}` : 'CPU-controlled'} · {t.conference} {t.division}</p>
              {!gm && SCHEMES[t.scheme] && <p className="identity" title={SCHEMES[t.scheme].desc}><b>Identity: {SCHEMES[t.scheme].name}</b> · {SCHEMES[t.scheme].desc}</p>}
            </div>
            <div className="team-stats">
              <div><b>{roster.length}</b><span>Players</span></div>
              <div><b>{avg == null ? '—' : gradeFromPct(avg)}</b><span>Avg grade</span></div>
              <div><b>{fmtMoney(cap)}</b><span>Value</span></div>
              <div><b>{left}</b><span>Picks left</span></div>
            </div>
          </div>
          <div className="tsecs">
            <Section title="Forwards" list={F} need={14} />
            <Section title="Defense" list={D} need={7} />
            <Section title="Goalies" list={G} need={2} />
          </div>
          <p className="footnote">Targets match the game's roster minimums: 14 F, 7 D, 2 G. Missing spots are generated by the game when the league starts.</p>
        </div>
      )}
    </div>
  )
}
