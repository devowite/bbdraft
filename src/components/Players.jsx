import { useMemo, useState } from 'react'
import { GOALIE_ATTRS, SKATER_ATTRS, fmtMoney, groupOf } from '../lib/roster'
import { GradeBadge, Modal, PosChip, TeamLogo, teamName, titleCase } from './ui'

const avg = (d, ks) => { const v = ks.map((k) => parseFloat(d[k])).filter((x) => !isNaN(x)); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null }
// Grouped columns, following what each rating does in the game guide
const SK_COLS = [
  ['SKT', (d) => avg(d, ['speed', 'agility']), 'Skating: full-stride speed plus agility (first strides, turns, edges).'],
  ['SHT', (d) => avg(d, ['wrist_shot', 'slap_shot', 'accuracy']), 'Shooting: wrist and slap shot power plus accuracy.'],
  ['PLY', (d) => avg(d, ['passing', 'hands']), 'Playmaking: passing plus hands (dekes, loose pucks, receiving passes, tip-ins).'],
  ['DEF', (d) => parseInt(d.stick_check) || null, 'Defense: stick check, the poke-check reach that also makes him harder to deke.'],
  ['PHY', (d) => avg(d, ['body_check', 'toughness']), 'Physical: how hard he hits plus how well he takes a hit.'],
  ['STA', (d) => parseInt(d.stamina) || null, 'Stamina: how quickly he tires. Burst uses the same energy.'],
  ['FO', (d) => parseInt(d.faceoff) || null, 'Faceoff: matters most for centers.'],
]
const G_COLS = [
  ['REF', (d) => parseInt(d.reflexes) || null, 'Reflex: reaction speed, and how often he gets a piece of a shot.'],
  ['GLV', (d) => parseInt(d.glove) || null, 'Glove hand reach.'],
  ['BLK', (d) => parseInt(d.blocker) || null, 'Blocker hand reach.'],
  ['POS', (d) => parseInt(d.positioning) || null, 'Position: side-to-side movement, cutting angles, reading the shooter.'],
  ['REB', (d) => parseInt(d.rebound) || null, 'Rebound control: corners, not the slot.'],
  ['PCK', (d) => parseInt(d.puck_play) || null, 'Puckplay: moving the puck up to his defensemen.'],
]
const heat = (v) => (v == null ? '' : v >= 85 ? 'h5' : v >= 78 ? 'h4' : v >= 70 ? 'h3' : v >= 60 ? 'h2' : 'h1')
const POS_FILTERS = ['ALL', 'F', 'C', 'LW', 'RW', 'D', 'LD', 'RD', 'G']

export function PlayersTab({ room, queue, toggleQueue, onOpen, onDraft, canDraft }) {
  const [q, setQ] = useState('')
  const [pos, setPos] = useState('ALL')
  const [avail, setAvail] = useState(true)
  const [onlyQ, setOnlyQ] = useState(false)
  const [sort, setSort] = useState({ k: 'ovr', dir: -1 })
  const [arch, setArch] = useState('')
  const qset = useMemo(() => new Set(queue), [queue])
  const goalieView = pos === 'G'
  const cols = goalieView ? G_COLS : SK_COLS

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    let list = room.players.filter((p) => {
      if (avail && p.pick) return false
      if (arch && p.arch?.name !== arch) return false
      if (onlyQ && !qset.has(p.pid)) return false
      if (pos === 'F' && groupOf(p.pos) !== 'F') return false
      if (pos === 'D' && groupOf(p.pos) !== 'D') return false
      if (!['ALL', 'F', 'D'].includes(pos) && p.pos !== pos) return false
      if (s && !`${p.first} ${p.last} ${p.data.birthplace || ''}`.toLowerCase().includes(s)) return false
      return true
    })
    const key = sort.k
    const val = (p) => {
      if (key === 'name') return `${p.last} ${p.first}`.toLowerCase()
      if (key === 'age') return p.age ?? 99
      if (key === 'ovr') return p.pct
      if (key === 'pot') return parseInt(p.data.potential) || p.ovr
      if (key === 'val') return p.contract.value
      if (key === 'pos') return p.pos
      const c = cols.find((c) => c[0] === key); return c ? c[1](p.data) ?? -1 : 0
    }
    list = list.slice().sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || b.pct - a.pct })
    return list
  }, [room.players, q, pos, avail, onlyQ, qset, sort, cols, arch])

  const th = (k, label, cls = '') => (
    <th className={`${cls} sortable ${sort.k === k ? 'sorted' : ''}`} onClick={() => setSort((s) => ({ k, dir: s.k === k ? -s.dir : k === 'name' || k === 'age' ? 1 : -1 }))}>
      {label}{sort.k === k ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}
    </th>
  )
  const hasPot = room.players.some((p) => p.data.potential)

  return (
    <div className="players-tab">
      <div className="filters">
        <input className="search" placeholder="Search players…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="seg sm">
          {POS_FILTERS.map((p) => <button key={p} className={pos === p ? 'on' : ''} onClick={() => setPos(p)}>{p === 'ALL' ? 'All' : p}</button>)}
        </div>
        <select value={arch} onChange={(e) => setArch(e.target.value)} className="sm-select" aria-label="Player type">
          <option value="">All player types</option>
          {[...new Set(room.players.filter((p) => pos === 'ALL' || (pos === 'F' ? groupOf(p.pos) === 'F' : pos === 'D' ? groupOf(p.pos) === 'D' : p.pos === pos)).map((p) => p.arch?.name).filter(Boolean))].sort().map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <label className="toggle"><input type="checkbox" checked={avail} onChange={(e) => setAvail(e.target.checked)} /> Available</label>
        <label className="toggle"><input type="checkbox" checked={onlyQ} onChange={(e) => setOnlyQ(e.target.checked)} /> Shortlist</label>
        <span className="muted count">{rows.length} players</span>
      </div>
      <div className="table-wrap">
        <table className="ptable">
          <thead>
            <tr>
              <th className="c-star" />
              {th('name', 'Player', 'c-name')}
              {th('pos', 'Pos')}
              {th('age', 'Age', 'num')}
              {th('ovr', 'Grade', 'num')}
              {hasPot && th('pot', 'POT', 'num')}
              {cols.map(([k, , tip]) => <th key={k} title={tip} className={`num sortable ${sort.k === k ? 'sorted' : ''}`} onClick={() => setSort((s) => ({ k, dir: s.k === k ? -s.dir : -1 }))}>{k}{sort.k === k ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>)}
              {th('val', 'Value', 'num')}
              <th className="c-act" />
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 400).map((p) => {
              const drafted = p.pick ? room.teamMap.get(p.pick.team_abbr) : null
              return (
                <tr key={p.pid} className={p.pick ? 'taken' : ''} onClick={() => onOpen(p.pid)}>
                  <td className="c-star" onClick={(e) => { e.stopPropagation(); if (!p.pick) toggleQueue(p.pid) }}>
                    <span className={`star ${qset.has(p.pid) ? 'on' : ''}`} title={qset.has(p.pid) ? 'Remove from shortlist' : 'Add to shortlist'}>{qset.has(p.pid) ? '★' : '☆'}</span>
                  </td>
                  <td className="c-name">
                    <b>{p.first} {p.last}</b>
                    <small title={p.arch?.desc}><span className="arch-name">{p.arch?.name}</span>{p.arch?.traits?.length ? ` · ${p.arch.traits.join(' · ')}` : ''}</small>
                  </td>
                  <td><PosChip pos={p.pos} /></td>
                  <td className="num">{p.age ?? '—'}</td>
                  <td className="num"><GradeBadge grade={p.grade} /></td>
                  {hasPot && <td className="num dim">{p.data.potential || '—'}</td>}
                  {cols.map(([k, f]) => { const v = f(p.data); return <td key={k} className={`num heat ${heat(v)}`}>{v ?? '—'}</td> })}
                  <td className="num money">{fmtMoney(p.contract.value)}{p.contract.estimated && <i title="Estimated from ratings — the roster file has no salary">*</i>}</td>
                  <td className="c-act" onClick={(e) => e.stopPropagation()}>
                    {p.pick ? (
                      <span className="drafted-by"><TeamLogo team={drafted} size={18} />#{p.pick.overall}</span>
                    ) : canDraft ? (
                      <button className="btn btn-draft" onClick={() => onDraft(p.pid)}>Draft</button>
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {rows.length > 400 && <div className="muted center pad">Showing the top 400 — narrow your search to see more.</div>}
        {rows.length === 0 && <div className="empty">No players match.</div>}
      </div>
      <p className="footnote">Grades rank each player's OVR (the game's plain average of all his ratings) against everyone else in this draft at his position: A+ is the top few percent, C+ is about average. Player types describe his style; hover any column or type for details. * Value is estimated from ratings and age when the roster file has no salary.</p>
    </div>
  )
}

export function PlayerModal({ room, pid, onClose, queue, toggleQueue, canDraft, onDraft }) {
  const p = pid != null ? room.playerMap.get(pid) : null
  if (!p) return null
  const d = p.data
  const isG = p.pos === 'G'
  const attrs = isG ? GOALIE_ATTRS : SKATER_ATTRS
  const drafted = p.pick ? room.teamMap.get(p.pick.team_abbr) : null
  const inQ = queue.includes(p.pid)
  const h = parseInt(d.height_in)
  return (
    <Modal open onClose={onClose} title="Player card" wide>
      <div className="pcard" style={{ '--tc': drafted?.primary_color || '#2a2b30' }}>
        <div className="pcard-hero">
          <div className="pcard-num">{d.num || ''}</div>
          <div className="pcard-id">
            <div className="row gap-s"><PosChip pos={p.pos} />{d.letter && <span className="letter">{d.letter}</span>}</div>
            <h2>{p.first} <b>{p.last}</b></h2>
            <div className="pcard-bio">
              {p.age && <span>Age {p.age}</span>}
              {h > 0 && <span>{Math.floor(h / 12)}'{h % 12}"</span>}
              {d.weight_lb && <span>{d.weight_lb} lb</span>}
              {(d.shoots || d.catches) && <span>{isG ? `Catches ${d.catches || d.shoots}` : `Shoots ${d.shoots}`}</span>}
              {d.birthplace && <span>{d.birthplace}</span>}
            </div>
          </div>
          <div className="pcard-ovr">
            <GradeBadge grade={p.grade} size="xl" />
            <span>GRADE</span>
            {d.potential && <small>POT {d.potential}</small>}
          </div>
        </div>
        {p.arch && (
          <div className="pcard-arch">
            <div className="pa-head"><b>{p.arch.name}</b>{isG && <span className="muted tiny">Goalie style, set by his best rating</span>}{p.arch.traits?.map((t) => <span key={t} className="trait">{t}</span>)}</div>
            <p>{p.arch.desc}</p>
          </div>
        )}
        <div className="pcard-grid">
          <div className="pcard-attrs">
            {attrs.map(([k, label, , help]) => {
              const v = parseInt(d[k])
              return (
                <div key={k} className="attr" title={help}>
                  <span className="attr-l">{label}</span>
                  <div className="bar"><i className={heat(v)} style={{ width: `${isNaN(v) ? 0 : v}%` }} /></div>
                  <b className="attr-v">{isNaN(v) ? '—' : v}</b>
                </div>
              )
            })}
          </div>
          <div className="pcard-side">
            <div className="kv"><span>Contract</span><b>{fmtMoney(p.contract.value)}{p.contract.years ? ` × ${p.contract.years} yr` : ''}</b></div>
            {p.contract.estimated && <div className="muted tiny">Estimated market value. No salary in the roster file.</div>}
            {p.contract.ntc && <div className="kv"><span>Clause</span><b>No-trade</b></div>}
            {d.dev_curve && <div className="kv"><span>Development</span><b>{titleCase(d.dev_curve)}</b></div>}
            {d.extension && <div className="kv"><span>Extension</span><b>{d.extension}</b></div>}
            <div className="kv"><span>Rank at {isG ? 'G' : groupOf(p.pos) === 'D' ? 'D' : 'F'}</span><b>Top {Math.max(1, Math.round(100 - p.pct))}%</b></div>
            {p.pick && (
              <div className="kv drafted"><span>Drafted</span><b className="row gap-s"><TeamLogo team={drafted} size={18} />#{p.pick.overall} · Rd {p.pick.round} · {drafted?.abbr}</b></div>
            )}
            {!p.pick && (
              <div className="pcard-actions">
                <button className={`btn ${inQ ? 'btn-ghost' : 'btn-secondary'}`} onClick={() => toggleQueue(p.pid)}>{inQ ? '★ On shortlist' : '☆ Add to shortlist'}</button>
                {canDraft && <button className="btn btn-draft btn-lg" onClick={() => { onDraft(p.pid); onClose() }}>Draft {p.last}</button>}
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
