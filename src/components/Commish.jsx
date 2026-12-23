import { useEffect, useRef, useState } from 'react'
import { Modal, TeamLogo, fmtSeconds, teamName, useToast } from './ui'
import { rpc } from '../lib/supabase'
import { buildRosterZip, download, gradeFromPct, originalAvailable, resultsCsv } from '../lib/roster'

const toLocalInput = (iso) => {
  if (!iso) return ''
  const d = new Date(iso); const off = d.getTimezoneOffset()
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16)
}

export function CommishModal({ open, onClose, room, seat }) {
  const [tab, setTab] = useState('control')
  const toast = useToast()
  const { draft } = room
  const call = async (fn, args = {}, ok) => {
    try { await rpc(fn, { p_token: seat.token, ...args }); if (ok) toast(ok, 'ok') } catch (e) { toast(e.message, 'error') }
  }
  return (
    <Modal open={open} onClose={onClose} title="Commissioner" wide>
      <div className="seg full mb">
        {[['control', 'Controls'], ['gms', 'Clubs & GMs'], ['order', 'Draft order'], ['settings', 'Settings']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === 'control' && <Controls room={room} call={call} />}
      {tab === 'gms' && <GMs room={room} call={call} seat={seat} />}
      {tab === 'order' && <Order room={room} call={call} />}
      {tab === 'settings' && <Settings room={room} call={call} key={draft.updated_at} />}
    </Modal>
  )
}

function Controls({ room, call }) {
  const { draft } = room
  const [confirm, setConfirm] = useState(false)
  const cur = room.current && room.teamMap.get(room.current.team_abbr)
  return (
    <div className="ctl">
      <div className="ctl-status">
        <span className={`status-pill s-${draft.status}`}>{draft.status}</span>
        {draft.status !== 'lobby' && <span className="muted">Pick {draft.current_pick} of {room.picks.length}{cur ? ` · ${cur.abbr} on the clock` : ''}</span>}
      </div>
      <div className="ctl-grid">
        {draft.status === 'lobby' && <button className="btn btn-primary btn-lg" onClick={() => call('admin_start', {}, 'Draft started')}>▶ Start draft now</button>}
        {draft.status === 'live' && <button className="btn btn-secondary" onClick={() => call('admin_pause', {}, 'Paused')}>❚❚ Pause</button>}
        {draft.status === 'paused' && <button className="btn btn-primary" onClick={() => call('admin_resume', {}, 'Resumed')}>▶ Resume</button>}
        {['live', 'paused'].includes(draft.status) && <button className="btn btn-secondary" onClick={() => call('admin_autopick_now', {}, 'Auto-picked')}>⚡ Auto-pick for {cur?.abbr || 'current club'}</button>}
        {draft.status !== 'lobby' && room.made.length > 0 && <button className="btn btn-secondary" onClick={() => call('admin_undo', {}, 'Last pick undone')}>↶ Undo last pick</button>}
      </div>
      <p className="muted tiny">While the draft is paused you can still make a pick for any club from the player list. Click an open cell on the board to hand a pick to another club (trades).</p>
      {draft.status !== 'lobby' && (
        <div className="danger-zone">
          <b>Reset to lobby</b>
          <p className="muted tiny">Clears every pick and returns the room to the lobby. GMs and clubs stay.</p>
          {confirm ? (
            <div className="row gap"><button className="btn btn-danger" onClick={() => { call('admin_reset', {}, 'Draft reset'); setConfirm(false) }}>Yes, clear all picks</button><button className="btn btn-ghost" onClick={() => setConfirm(false)}>Cancel</button></div>
          ) : <button className="btn btn-ghost" onClick={() => setConfirm(true)}>Reset draft…</button>}
        </div>
      )}
    </div>
  )
}

function GMs({ room, call, seat }) {
  const { teams, teamMap, participants, online } = room
  return (
    <div className="gms">
      <h4>Clubs</h4>
      <div className="gm-table">
        {teams.map((t0) => {
          const t = teamMap.get(t0.abbr)
          return (
            <div key={t.abbr} className="gm-row">
              <TeamLogo team={t} size={26} />
              <b>{teamName(t)}</b>
              <select value={t.participant_id || ''} onChange={(e) => call('admin_assign_team', { p_team: t.abbr, p_participant: e.target.value || null })}>
                <option value="">— CPU —</option>
                {participants.map((p) => <option key={p.id} value={p.id}>{p.name}{p.is_admin ? ' (commish)' : ''}</option>)}
              </select>
            </div>
          )
        })}
      </div>
      <h4>People in the room</h4>
      <div className="people">
        {participants.map((p) => {
          const owns = teams.filter((t) => t.participant_id === p.id).map((t) => t.abbr)
          return (
            <div key={p.id} className="person">
              <span className={`dot ${online.has(p.id) ? 'on' : ''}`} />
              <b>{p.name}</b>
              <span className="muted tiny">{owns.length ? owns.join(', ') : 'spectator'}{p.is_admin ? ' · commish' : ''}{p.autodraft ? ' · auto' : ''}</span>
              {p.id !== seat.participant_id && (
                <span className="row gap-s push">
                  <button className="btn btn-ghost btn-xs" onClick={() => call('admin_set_admin', { p_participant: p.id, p_on: !p.is_admin })}>{p.is_admin ? 'Remove commish' : 'Make co-commish'}</button>
                  <button className="btn btn-ghost btn-xs danger" onClick={() => call('admin_kick', { p_participant: p.id }, `${p.name} removed`)}>Remove</button>
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Order({ room, call }) {
  const { draft, teams, teamMap } = room
  const [list, setList] = useState(teams.slice().sort((a, b) => a.order_pos - b.order_pos).map((t) => t.abbr))
  const [drag, setDrag] = useState(null)
  useEffect(() => { setList(teams.slice().sort((a, b) => a.order_pos - b.order_pos).map((t) => t.abbr)) }, [teams])
  const locked = draft.status !== 'lobby'
  const move = (a, b) => { if (b < 0 || b >= list.length) return; const l = list.slice(); const [x] = l.splice(a, 1); l.splice(b, 0, x); setList(l) }
  return (
    <div>
      {locked ? <p className="muted">The order is locked once the draft starts. To move a single pick, click its open cell on the board.</p>
        : <p className="muted">Drag clubs or use the arrows, then save. {draft.order_type === 'snake' ? 'Snake order reverses every round.' : 'Straight order repeats every round.'}</p>}
      {!locked && (
        <div className="row gap mb">
          <button className="btn btn-ghost" onClick={() => setList(list.map((a) => [Math.random(), a]).sort((x, y) => x[0] - y[0]).map((x) => x[1]))}>🎲 Randomize</button>
          <button className="btn btn-primary" onClick={() => call('admin_set_order', { p_abbrs: list }, 'Order saved')}>Save order</button>
        </div>
      )}
      <ol className="order-list">
        {list.map((a, i) => {
          const t = teamMap.get(a)
          return (
            <li key={a} draggable={!locked} onDragStart={() => setDrag(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { move(drag, i); setDrag(null) }}>
              <span className="qn">{i + 1}</span><TeamLogo team={t} size={24} /><b>{teamName(t)}</b>
              <span className="muted tiny">{t.participant_id ? room.partMap.get(t.participant_id)?.name : 'CPU'}</span>
              {!locked && <span className="push row gap-s"><button className="icon-btn xs" onClick={() => move(i, i - 1)}>▲</button><button className="icon-btn xs" onClick={() => move(i, i + 1)}>▼</button></span>}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function Settings({ room, call }) {
  const { draft } = room
  const [name, setName] = useState(draft.name)
  const [secs, setSecs] = useState(draft.pick_seconds)
  const [rounds, setRounds] = useState(draft.rounds)
  const [orderType, setOrderType] = useState(draft.order_type)
  const [cpu, setCpu] = useState(draft.cpu_mode)
  const [when, setWhen] = useState(toLocalInput(draft.scheduled_at))
  const [reveal, setReveal] = useState(draft.reveal_picks !== false)
  const lobby = draft.status === 'lobby'
  const save = () => call('admin_update_settings', {
    p_settings: {
      name, pick_seconds: Math.max(10, Math.min(86400, parseInt(secs) || 90)), cpu_mode: cpu, reveal_picks: reveal,
      ...(lobby ? { rounds: Math.max(1, Math.min(60, parseInt(rounds) || 1)), order_type: orderType, scheduled_at: when ? new Date(when).toISOString() : '' } : {}),
    },
  }, 'Settings saved')
  return (
    <div className="form-grid">
      <label className="field span2"><span>Draft name</span><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field"><span>Pick clock (seconds)</span><input type="number" min={10} max={86400} value={secs} onChange={(e) => setSecs(e.target.value)} /><small className="muted">{fmtSeconds(parseInt(secs) || 0)} — applies from the next pick.</small></label>
      <div className="field"><span>Clubs without a GM</span>
        <div className="seg"><button className={cpu === 'auto' ? 'on' : ''} onClick={() => setCpu('auto')}>Auto-pick fast</button><button className={cpu === 'timer' ? 'on' : ''} onClick={() => setCpu('timer')}>Full clock</button></div>
      </div>
      <div className="field span2"><span>Pick reveal</span>
        <div className="seg"><button className={reveal ? 'on' : ''} onClick={() => setReveal(true)}>Suspense reveal for the first 10 picks</button><button className={!reveal ? 'on' : ''} onClick={() => setReveal(false)}>Off</button></div>
        <small className="muted">A drumroll build-up before each top-10 pick is shown. Adds a few seconds to the clock after each of those picks.</small>
      </div>
      <label className="field"><span>Rounds</span><input type="number" disabled={!lobby} min={1} max={60} value={rounds} onChange={(e) => setRounds(e.target.value)} /></label>
      <div className="field"><span>Order format</span>
        <div className="seg"><button disabled={!lobby} className={orderType === 'snake' ? 'on' : ''} onClick={() => setOrderType('snake')}>Snake</button><button disabled={!lobby} className={orderType === 'linear' ? 'on' : ''} onClick={() => setOrderType('linear')}>Straight</button></div>
      </div>
      <label className="field span2"><span>Scheduled start</span>
        <div className="row gap"><input type="datetime-local" disabled={!lobby} value={when} onChange={(e) => setWhen(e.target.value)} />{lobby && when && <button className="btn btn-ghost" onClick={() => setWhen('')}>Clear (manual start)</button>}</div>
      </label>
      <div className="span2 row"><button className="btn btn-primary" onClick={save}>Save settings</button></div>
    </div>
  )
}

export function ExportPanel({ room, isAdmin }) {
  const toast = useToast()
  const [undrafted, setUndrafted] = useState('drop')
  const [busy, setBusy] = useState(false)
  const { draft } = room
  const done = draft.status === 'complete'
  const total = room.made.length
  const left = room.players.filter((p) => !p.pick).length

  const [stored, setStored] = useState(null)
  const fileRef = useRef(null)
  useEffect(() => { originalAvailable(room.zipUrl).then(setStored) }, [room.zipUrl])
  async function zip(zipFile) {
    setBusy(true)
    try {
      const { blob, warnings, count } = await buildRosterZip({
        zipUrl: room.zipUrl, zipFile, draftName: draft.name, picks: room.picks, players: room.players, teams: room.teams, undrafted,
      })
      download(blob, `${draft.name.replace(/[^\w\- ]+/g, '').trim() || 'draft'} roster.zip`)
      toast(`Roster file built with ${count} players.`, 'ok')
      warnings.forEach((w) => toast(w, 'info'))
    } catch (e) {
      if (e.code === 'NEED_ORIGINAL') { setStored(false); toast(e.message, 'info') } else toast(e.message, 'error')
    } finally { setBusy(false) }
  }
  function csv() {
    const text = resultsCsv({ picks: room.picks, players: room.players, teams: room.teams, participants: room.participants })
    download(new Blob([text], { type: 'text/csv' }), `${draft.code}-draft-results.csv`)
  }

  return (
    <div className="export">
      <div className="export-hero">
        <div>
          <h2>{done ? 'Draft complete' : 'Results & export'}</h2>
          <p className="muted">{total} picks made{left ? ` · ${left} players undrafted` : ''}.</p>
        </div>
      </div>
      <div className="export-cards">
        <div className="xcard">
          <h4>Game roster file (.zip)</h4>
          <p className="muted tiny">Same clubs, logos and coaches as the uploaded file, with every drafted player moved to his new club. Lines, pairs and goalies are set by grade (12 F, 6 D, 2 G dressed + 3 reserves); the rest go to the farm. Captain letters are cleared and duplicate sweater numbers are renumbered. Import it in game with Locker Room → Rosters → Import Roster File, then pick it on CLUBS when you start the online league.</p>
          <div className="field">
            <span>Undrafted players</span>
            <div className="seg sm">
              <button className={undrafted === 'drop' ? 'on' : ''} onClick={() => setUndrafted('drop')}>Leave out</button>
              <button className={undrafted === 'original' ? 'on' : ''} onClick={() => setUndrafted('original')}>Keep on original club</button>
            </div>
          </div>
          {stored === false ? (
            <div className="local-src">
              <p className="muted tiny">This roster file was too big to keep online. Choose the same zip that was uploaded when the draft was created. It stays on your computer; nothing is uploaded.</p>
              <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) zip(f) }} />
              <button className="btn btn-primary" disabled={busy || (!done && !isAdmin) || total === 0} onClick={() => fileRef.current?.click()}>{busy ? 'Building…' : 'Choose roster file & download'}</button>
            </div>
          ) : (
            <button className="btn btn-primary" disabled={busy || stored === null || (!done && !isAdmin) || total === 0} onClick={() => zip()}>{busy ? 'Building…' : 'Download roster .zip'}</button>
          )}
          {!done && !isAdmin && <p className="muted tiny">Available when the draft is complete.</p>}
          {!done && isAdmin && total > 0 && <p className="muted tiny">The draft isn't finished — this exports the picks made so far.</p>}
        </div>
        <div className="xcard">
          <h4>Draft results (.csv)</h4>
          <p className="muted tiny">Every pick with round, club, GM, player, position, age and grade. Opens in any spreadsheet.</p>
          <button className="btn btn-secondary" disabled={total === 0} onClick={csv}>Download results .csv</button>
        </div>
      </div>
      {total > 0 && <DraftGrades room={room} />}
    </div>
  )
}

function DraftGrades({ room }) {
  const rows = room.teams.map((t0) => {
    const t = room.teamMap.get(t0.abbr)
    const mine = room.picks.filter((p) => p.team_abbr === t.abbr && p.player_pid != null).map((p) => room.playerMap.get(p.player_pid)).filter(Boolean)
    const top = mine.slice().sort((a, b) => b.pct - a.pct)
    const core = top.slice(0, Math.min(20, top.length))
    const score = core.length ? core.reduce((a, p) => a + p.pct, 0) / core.length : 0
    return { t, n: mine.length, score, best: top[0] }
  }).sort((a, b) => b.score - a.score)
  return (
    <div className="grades">
      <h4>Power ranking by drafted talent</h4>
      {rows.map((r, i) => (
        <div key={r.t.abbr} className="grade-row" style={{ '--tc': r.t.primary_color }}>
          <span className="qn">{i + 1}</span><TeamLogo team={r.t} size={24} /><b>{teamName(r.t)}</b>
          <span className="muted tiny">{r.best ? `Best: ${r.best.first} ${r.best.last} (${r.best.grade})` : ''}</span>
          <div className="gbar"><i style={{ width: `${Math.max(2, r.score)}%` }} /></div>
          <b className="mono">{r.score ? gradeFromPct(r.score) : '—'}</b>
        </div>
      ))}
      <p className="footnote">Average grade of each club's top 20 drafted players.</p>
    </div>
  )
}
