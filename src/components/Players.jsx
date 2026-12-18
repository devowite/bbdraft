import { useMemo, useState } from 'react'
import { GOALIE_ATTRS, SKATER_ATTRS, fmtMoney, groupOf } from '../lib/roster'
import { Modal, OvrBadge, PosChip, TeamLogo, teamName, titleCase } from './ui'

const avg = (d, ks) => { const v = ks.map((k) => parseFloat(d[k])).filter((x) => !isNaN(x)); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null }
const SK_COLS = [
  ['SPD', (d) => avg(d, ['speed', 'agility'])],
  ['SHT', (d) => avg(d, ['wrist_shot', 'slap_shot', 'accuracy'])],
  ['PLY', (d) => avg(d, ['passing', 'hands'])],
  ['DEF', (d) => avg(d, ['body_check', 'stick_check'])],
  ['PHY', (d) => avg(d, ['toughness', 'stamina'])],
]
const G_COLS = [
  ['REF', (d) => parseInt(d.reflexes) || null], ['GLV', (d) => parseInt(d.glove) || null],
  ['BLK', (d) => parseInt(d.blocker) || null], ['POS', (d) => parseInt(d.positioning) || null],
  ['REB', (d) => parseInt(d.rebound) || null],
]
const heat = (v) => (v == null ? '' : v >= 85 ? 'h5' : v >= 78 ? 'h4' : v >= 70 ? 'h3' : v >= 60 ? 'h2' : 'h1')
const POS_FILTERS = ['ALL', 'F', 'C', 'LW', 'RW', 'D', 'LD', 'RD', 'G']

export function PlayersTab({ room, queue, toggleQueue, onOpen, onDraft, canDraft }) {
  const [q, setQ] = useState('')
  const [pos, setPos] = useState('ALL')
  const [avail, setAvail] = useState(true)
  const [onlyQ, setOnlyQ] = useState(false)
  const [sort, setSort] = useState({ k: 'ovr', dir: -1 })
  const [team, setTeam] = useState('')
  const qset = useMemo(() => new Set(queue), [queue])
  const goalieView = pos === 'G'
  const cols = goalieView ? G_COLS : SK_COLS

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    let list = room.players.filter((p) => {
      if (avail && p.pick) return false
      if (onlyQ && !qset.has(p.pid)) return false
      if (team && p.orig_abbr !== team) return false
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
      if (key === 'ovr') return p.ovr
      if (key === 'pot') return parseInt(p.data.potential) || p.ovr
      if (key === 'val') return p.contract.value
      if (key === 'pos') return p.pos
      const c = cols.find((c) => c[0] === key); return c ? c[1](p.data) ?? -1 : 0
    }
    list = list.slice().sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || b.ovr - a.ovr })
    return list
  }, [room.players, q, pos, avail, onlyQ, qset, sort, team, cols])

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
        <select value={team} onChange={(e) => setTeam(e.target.value)} className="sm-select" aria-label="Previous club">
          <option value="">Any previous club</option>
          {[...new Set(room.players.map((p) => p.orig_abbr))].sort().map((a) => <option key={a} value={a}>{a}</option>)}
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
              {th('ovr', 'OVR', 'num')}
              {hasPot && th('pot', 'POT', 'num')}
              {cols.map(([k]) => <th key={k} className={`num sortable ${sort.k === k ? 'sorted' : ''}`} onClick={() => setSort((s) => ({ k, dir: s.k === k ? -s.dir : -1 }))}>{k}{sort.k === k ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>)}
              {th('val', 'Value', 'num')}
              <th>Prev</th>
              <th className="c-act" />
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 400).map((p) => {
              const prev = room.teamMap.get(p.orig_abbr)
              const drafted = p.pick ? room.teamMap.get(p.pick.team_abbr) : null
              return (
                <tr key={p.pid} className={p.pick ? 'taken' : ''} onClick={() => onOpen(p.pid)}>
                  <td className="c-star" onClick={(e) => { e.stopPropagation(); if (!p.pick) toggleQueue(p.pid) }}>
                    <span className={`star ${qset.has(p.pid) ? 'on' : ''}`} title={qset.has(p.pid) ? 'Remove from shortlist' : 'Add to shortlist'}>{qset.has(p.pid) ? '★' : '☆'}</span>
                  </td>
                  <td className="c-name">
                    <b>{p.first} {p.last}</b>
                    <small>{p.data.shoots ? `Shoots ${p.data.shoots}` : ''}{p.data.height_in ? ` · ${Math.floor(p.data.height_in / 12)}'${p.data.height_in % 12}"` : ''}{p.data.weight_lb ? ` · ${p.data.weight_lb} lb` : ''}</small>
                  </td>
                  <td><PosChip pos={p.pos} /></td>
                  <td className="num">{p.age ?? '—'}</td>
                  <td className="num"><OvrBadge ovr={p.ovr} /></td>
                  {hasPot && <td className="num dim">{p.data.potential || '—'}</td>}
                  {cols.map(([k, f]) => { const v = f(p.data); return <td key={k} className={`num heat ${heat(v)}`}>{v ?? '—'}</td> })}
                  <td className="num money">{fmtMoney(p.contract.value)}{p.contract.estimated && <i title="Estimated from ratings — the roster file has no salary">*</i>}</td>
                  <td>{prev ? <span className="prev"><TeamLogo team={prev} size={18} />{prev.abbr}</span> : <span className="dim">{p.orig_abbr || '—'}</span>}</td>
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
      <p className="footnote">* Value is estimated from ratings and age when the roster file has no salary. OVR is calculated from position-weighted ratings.</p>
    </div>
  )
}

export function PlayerModal({ room, pid, onClose, queue, toggleQueue, canDraft, onDraft }) {
  const p = pid != null ? room.playerMap.get(pid) : null
  if (!p) return null
  const d = p.data
  const isG = p.pos === 'G'
  const attrs = isG ? GOALIE_ATTRS : SKATER_ATTRS
  const prev = room.teamMap.get(p.orig_abbr)
  const drafted = p.pick ? room.teamMap.get(p.pick.team_abbr) : null
  const inQ = queue.includes(p.pid)
  const h = parseInt(d.height_in)
  return (
    <Modal open onClose={onClose} title="Player card" wide>
      <div className="pcard" style={{ '--tc': (drafted || prev)?.primary_color || '#1e293b' }}>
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
            <OvrBadge ovr={p.ovr} size="xl" />
            <span>OVR</span>
            {d.potential && <small>POT {d.potential}</small>}
          </div>
        </div>
        <div className="pcard-grid">
          <div className="pcard-attrs">
            {attrs.map(([k, label]) => {
              const v = parseInt(d[k])
              return (
                <div key={k} className="attr">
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
            <div className="kv"><span>Previous club</span><b className="row gap-s">{prev && <TeamLogo team={prev} size={18} />}{prev ? teamName(prev) : p.orig_abbr}</b></div>
            {d.level && <div className="kv"><span>Level</span><b>{d.level}{d.unit ? ` · ${d.unit}` : ''}</b></div>}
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
