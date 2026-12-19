import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useDraftRoom } from '../lib/useDraftRoom'
import { clearSeat, getSeat, rpc, setSeat } from '../lib/supabase'
import { Brand, GradeBadge, Modal, PosChip, TeamLogo, fmtClock, fmtSeconds, teamName, useToast } from '../components/ui'
import { isMuted, playBell, playJingle, playTurn, setMuted } from '../lib/sounds'
import RevealOverlay from '../components/Reveal'
import JoinGate from '../components/JoinGate'
import { PlayerModal, PlayersTab } from '../components/Players'
import { BoardTab, TeamsTab } from '../components/BoardTeams'
import { FeedPanel, QueuePanel } from '../components/Sidebar'
import { CommishModal, ExportPanel } from '../components/Commish'

export default function Room() {
  const { code } = useParams()
  const [seat, setSeatState] = useState(() => getSeat(code))
  const room = useDraftRoom(code, seat)
  const [params, setParams] = useSearchParams()

  // commissioner/recovery link: /d/CODE?seat=TOKEN
  useEffect(() => {
    const tok = params.get('seat')
    if (!tok) return
    params.delete('seat'); setParams(params, { replace: true })
    rpc('whoami', { p_token: tok }).then((r) => {
      const s = { token: tok, participant_id: r.participant_id, name: r.name }
      setSeat(code, s); setSeatState(s)
    }).catch(() => {})
  }, []) // eslint-disable-line

  useEffect(() => {
    if (room.me?.invalid) { clearSeat(code); setSeatState(null) }
  }, [room.me, code])

  if (room.loading) return <div className="loading"><div className="puck" /><span>Loading draft room…</span></div>
  if (room.error) return (
    <div className="loading"><Brand /><h2>Room not found</h2><p className="muted">{room.error}</p><a className="btn btn-primary" href="/">Back home</a></div>
  )
  if (!seat) return <JoinGate room={room} onJoined={(s) => setSeatState(s)} />
  return <DraftRoom room={room} seat={seat} onLeave={() => { clearSeat(code); setSeatState(null) }} />
}

function DraftRoom({ room, seat, onLeave }) {
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const { draft, me } = room
  const isAdmin = !!me?.is_admin
  const [tab, setTab] = useState('players')
  const [openPid, setOpenPid] = useState(null)
  const [commish, setCommish] = useState(false)
  const [invite, setInvite] = useState(params.get('created') === '1')
  const [reassign, setReassign] = useState(null)
  const [queue, setQueueState] = useState([])
  const [autodraft, setAutodraftState] = useState(false)
  const [sideOpen, setSideOpen] = useState(false)
  const [muted, setMutedState] = useState(isMuted())
  const [reveal, setReveal] = useState(null)
  const revealed = useRef(new Set())

  useEffect(() => { if (me && !me.invalid) { setQueueState(me.queue || []); setAutodraftState(!!me.autodraft) } }, [me?.participant_id]) // eslint-disable-line
  useEffect(() => { if (params.get('created')) { params.delete('created'); setParams(params, { replace: true }) } }, []) // eslint-disable-line

  // persist shortlist (debounced)
  const saveT = useRef()
  const setQueue = useCallback((ids) => {
    setQueueState(ids)
    clearTimeout(saveT.current)
    saveT.current = setTimeout(() => rpc('set_queue', { p_token: seat.token, p_pids: ids }).catch((e) => toast(e.message, 'error')), 400)
  }, [seat.token, toast])
  // drop drafted players locally too
  useEffect(() => {
    setQueueState((q) => { const n = q.filter((pid) => !room.playerMap.get(pid)?.pick); return n.length === q.length ? q : n })
  }, [room.picks]) // eslint-disable-line
  const toggleQueue = useCallback((pid) => {
    setQueue(queue.includes(pid) ? queue.filter((x) => x !== pid) : [...queue, pid])
  }, [queue, setQueue])
  const setAutodraft = async (on) => {
    setAutodraftState(on)
    try { await rpc('set_autodraft', { p_token: seat.token, p_on: on }); toast(on ? 'Auto-draft on — your shortlist picks for you.' : 'Auto-draft off.', 'ok') } catch (e) { toast(e.message, 'error'); setAutodraftState(!on) }
  }

  const canDraft = room.isMyTurn || (isAdmin && ['live', 'paused'].includes(draft.status))
  const draftPlayer = useCallback(async (pid) => {
    const p = room.playerMap.get(pid)
    try {
      await rpc('make_pick', { p_token: seat.token, p_pid: pid })
      toast(`${room.current?.team_abbr || ''} selects ${p.first} ${p.last}`, 'ok')
    } catch (e) { toast(e.message, 'error') }
  }, [room.playerMap, room.current, seat.token, toast])

  // on-the-clock alerts
  const wasMine = useRef(false)
  useEffect(() => {
    if (room.isMyTurn && !wasMine.current) {
      playTurn(); toast("You're on the clock!", 'turn')
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
        try { new Notification('You\'re on the clock', { body: draft.name }) } catch {}
      }
    }
    wasMine.current = room.isMyTurn
  }, [room.isMyTurn]) // eslint-disable-line
  useEffect(() => {
    const base = draft.name
    if (room.isMyTurn) {
      let f = false
      const t = setInterval(() => { document.title = (f = !f) ? '⏰ YOUR PICK' : base }, 1000)
      return () => { clearInterval(t); document.title = base }
    }
    document.title = `${base} · Draft Room`
  }, [room.isMyTurn, draft.name])
  useEffect(() => {
    if (room.myTeams.length && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {})
  }, [room.myTeams.length])

  // announce each pick; the first 10 get the suspense reveal
  const lastPick = useRef(room.made[0]?.overall)
  useEffect(() => {
    const top = room.made[0]
    if (top && top.overall !== lastPick.current && lastPick.current !== undefined) {
      const p = room.playerMap.get(top.player_pid)
      const fresh = top.made_at && room.serverNow - new Date(top.made_at).getTime() < 20000
      if (p && draft.reveal_picks !== false && top.overall <= 10 && fresh && !revealed.current.has(top.overall)) {
        revealed.current.add(top.overall)
        setReveal(top)
      } else if (p && !room.myTeams.includes(top.team_abbr)) {
        toast(`#${top.overall} ${top.team_abbr}: ${p.first} ${p.last} (${p.pos}, ${p.grade})`, 'info')
      }
    }
    lastPick.current = top?.overall ?? null
  }, [room.made]) // eslint-disable-line

  // jingle when the draft goes live
  const prevStatus = useRef(draft.status)
  useEffect(() => {
    if (prevStatus.current === 'lobby' && draft.status === 'live') { playJingle(); toast('The draft is under way!', 'turn') }
    prevStatus.current = draft.status
  }, [draft.status]) // eslint-disable-line

  // warning bell with 10 seconds left on your clock
  const belled = useRef(null)
  useEffect(() => {
    const ms = room.remainingMs
    if (room.isMyTurn && draft.pick_seconds >= 20 && ms != null && ms > 0 && ms <= 10000 && belled.current !== draft.current_pick) {
      belled.current = draft.current_pick
      playBell(); toast('10 seconds left!', 'error')
    }
  }, [room.remainingMs, room.isMyTurn, draft.current_pick, draft.pick_seconds]) // eslint-disable-line

  const inviteUrl = `${window.location.origin}/d/${draft.code}`
  const copy = (txt, msg) => navigator.clipboard?.writeText(txt).then(() => toast(msg, 'ok'), () => toast(txt, 'info'))
  const myTeam = room.myTeams[0] ? room.teamMap.get(room.myTeams[0]) : null

  return (
    <div className="room">
      <header className="topbar">
        <Brand small />
        <div className="tb-title">
          <b>{draft.name}</b>
          <span className={`status-pill s-${draft.status}`}>{draft.status === 'live' ? '● Live' : draft.status}</span>
        </div>
        <button className="code-chip" onClick={() => setInvite(true)} title="Invite GMs">
          <span>CODE</span><b>{draft.code}</b>
        </button>
        <div className="tb-right">
          <button className={`icon-btn ${muted ? 'off' : ''}`} title={muted ? 'Sound off' : 'Sound on'} aria-label="Toggle sound"
            onClick={() => { setMuted(!muted); setMutedState(!muted) }}>{muted ? '🔇' : '🔊'}</button>
          {isAdmin && <button className="btn btn-secondary btn-sm" onClick={() => setCommish(true)}>⚙ Commissioner</button>}
          <div className="me-chip">
            {myTeam && <TeamLogo team={myTeam} size={22} />}
            <span>{me?.name || seat.name}</span>
          </div>
          <button className="icon-btn side-toggle" onClick={() => setSideOpen((x) => !x)} aria-label="Toggle sidebar">☰</button>
        </div>
      </header>

      <Hero room={room} isAdmin={isAdmin} onStart={() => rpc('admin_start', { p_token: seat.token }).catch((e) => toast(e.message, 'error'))} onOpen={setOpenPid} />

      {!room.myTeams.length && draft.status !== 'complete' && <ClaimBar room={room} seat={seat} />}

      <div className={`room-body ${sideOpen ? 'side-open' : ''}`}>
        <main className="room-main">
          <nav className="tabs">
            {[['players', 'Players'], ['board', 'Draft board'], ['teams', 'Teams'], ['results', draft.status === 'complete' ? 'Results ★' : 'Results']].map(([k, l]) => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
            ))}
          </nav>
          <div className="tab-body">
            {tab === 'players' && <PlayersTab room={room} queue={queue} toggleQueue={toggleQueue} onOpen={setOpenPid} onDraft={draftPlayer} canDraft={canDraft} />}
            {tab === 'board' && <BoardTab room={room} onOpen={setOpenPid} isAdmin={isAdmin} onReassign={setReassign} />}
            {tab === 'teams' && <TeamsTab room={room} onOpen={setOpenPid} defaultTeam={room.myTeams[0]} />}
            {tab === 'results' && <ExportPanel room={room} isAdmin={isAdmin} />}
          </div>
        </main>
        <aside className="room-side">
          <QueuePanel room={room} queue={queue} setQueue={setQueue} onOpen={setOpenPid} autodraft={autodraft} setAutodraft={setAutodraft} seat={seat} canDraft={room.isMyTurn} onDraft={draftPlayer} />
          <FeedPanel room={room} seat={seat} onOpen={setOpenPid} />
          <button className="btn btn-ghost btn-xs leave" onClick={() => { if (confirm('Leave this seat on this device? You will need to rejoin with the code.')) onLeave() }}>Leave seat on this device</button>
        </aside>
      </div>

      {reveal && <RevealOverlay room={room} pick={reveal} onDone={() => setReveal(null)} />}
      <PlayerModal room={room} pid={openPid} onClose={() => setOpenPid(null)} queue={queue} toggleQueue={toggleQueue} canDraft={canDraft} onDraft={draftPlayer} />
      {isAdmin && <CommishModal open={commish} onClose={() => setCommish(false)} room={room} seat={seat} />}

      <Modal open={invite} onClose={() => setInvite(false)} title="Invite your GMs">
        <div className="invite">
          <p className="muted">Share this code or link. Anyone with it can join, enter a name and claim an open club.</p>
          <div className="big-code">{draft.code.split('').map((c, i) => <span key={i}>{c}</span>)}</div>
          <div className="row gap">
            <input readOnly value={inviteUrl} onFocus={(e) => e.target.select()} />
            <button className="btn btn-primary" onClick={() => copy(inviteUrl, 'Invite link copied')}>Copy link</button>
          </div>
          {isAdmin && (
            <div className="admin-link">
              <b>Your commissioner link</b>
              <p className="muted tiny">Keep this private. Open it on another device to get back into the commissioner seat.</p>
              <button className="btn btn-ghost btn-sm" onClick={() => copy(`${inviteUrl}?seat=${seat.token}`, 'Commissioner link copied')}>Copy commissioner link</button>
            </div>
          )}
        </div>
      </Modal>

      <Modal open={!!reassign} onClose={() => setReassign(null)} title={reassign ? `Pick #${reassign.overall} · Round ${reassign.round}` : ''}>
        {reassign && (
          <div>
            <p className="muted">Currently owned by <b>{reassign.team_abbr}</b>. Give this pick to:</p>
            <div className="reassign-grid">
              {room.teams.map((t0) => { const t = room.teamMap.get(t0.abbr); return (
                <button key={t.abbr} className={`team-pill ${t.abbr === reassign.team_abbr ? 'on' : ''}`} style={{ '--tc': t.primary_color }}
                  onClick={async () => { try { await rpc('admin_set_pick_team', { p_token: seat.token, p_overall: reassign.overall, p_team: t.abbr }); toast('Pick moved', 'ok'); setReassign(null) } catch (e) { toast(e.message, 'error') } }}>
                  <TeamLogo team={t} size={22} /><b>{t.abbr}</b>
                </button>
              ) })}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

function ClaimBar({ room, seat }) {
  const toast = useToast()
  const open = room.teams.filter((t) => !t.participant_id)
  const [sel, setSel] = useState('')
  if (!open.length) return null
  return (
    <div className="claim-bar">
      <span>You're watching. {open.length} club{open.length > 1 ? 's are' : ' is'} open:</span>
      <select value={sel} onChange={(e) => setSel(e.target.value)}>
        <option value="">Choose a club…</option>
        {open.map((t) => <option key={t.abbr} value={t.abbr}>{teamName(t)}</option>)}
      </select>
      <button className="btn btn-primary btn-sm" disabled={!sel} onClick={async () => { try { await rpc('claim_team', { p_token: seat.token, p_team: sel }); toast(`You now run ${sel}`, 'ok') } catch (e) { toast(e.message, 'error') } }}>Claim</button>
    </div>
  )
}

function Hero({ room, isAdmin, onStart, onOpen }) {
  const { draft, current, teamMap, remainingMs } = room
  const nextUp = room.upcoming.filter((p) => p.overall > draft.current_pick).slice(0, 12)
  const last = room.made[0]
  const lastP = last ? room.playerMap.get(last.player_pid) : null

  if (draft.status === 'lobby') {
    const claimed = room.teams.filter((t) => t.participant_id).length
    return (
      <section className="hero lobby">
        <div className="hero-lobby">
          <div>
            <p className="eyebrow">Lobby</p>
            <h2>{draft.scheduled_at ? 'Draft starts in' : 'Waiting for the commissioner'}</h2>
            {draft.scheduled_at && <div className="countdown">{fmtClock(remainingMs)}</div>}
            <p className="muted">{draft.scheduled_at ? new Date(draft.scheduled_at).toLocaleString(undefined, { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' · ' : ''}
              {room.teams.length} clubs · {draft.rounds} rounds · {draft.order_type === 'snake' ? 'snake' : 'straight'} · {fmtSeconds(draft.pick_seconds)} per pick · {claimed} claimed</p>
            <p className="muted tiny">Build your shortlist now — star players in the list below.</p>
          </div>
          <div className="lobby-gms">
            {room.teams.map((t0) => { const t = teamMap.get(t0.abbr); const p = t.participant_id && room.partMap.get(t.participant_id); return (
              <div key={t.abbr} className={`lg ${p ? 'on' : ''}`} title={p ? `${t.abbr}: ${p.name}` : `${t.abbr}: open`}>
                <TeamLogo team={t} size={30} />
                {p && <span className={`dot ${room.online.has(p.id) ? 'on' : ''}`} />}
              </div>
            ) })}
          </div>
          {isAdmin && <button className="btn btn-primary btn-lg" onClick={onStart}>▶ Start draft</button>}
        </div>
      </section>
    )
  }

  if (draft.status === 'complete') {
    return (
      <section className="hero done">
        <div className="hero-done">
          <p className="eyebrow">Final</p>
          <h2>The draft is complete</h2>
          <p className="muted">{room.made.length} players selected. Head to Results to download the roster file.</p>
        </div>
      </section>
    )
  }

  const t = current && teamMap.get(current.team_abbr)
  const gm = t?.participant_id ? room.partMap.get(t.participant_id) : null
  const total = (gm && !gm.autodraft) || (!gm && draft.cpu_mode === 'timer') ? draft.pick_seconds * 1000 : 3000
  const pct = remainingMs != null ? Math.max(0, Math.min(1, remainingMs / total)) : 0
  const urgent = remainingMs != null && remainingMs < 10000 && draft.status === 'live'
  const roundSize = room.teams.length

  return (
    <section className={`hero live ${room.isMyTurn ? 'mine' : ''}`} style={{ '--tc': t?.primary_color || '#2a2b30', '--tc2': t?.secondary_color || '#a1a1aa' }}>
      <div className="otc">
        <div className="otc-logo"><TeamLogo team={t} size={84} /></div>
        <div className="otc-info">
          <p className="eyebrow">{room.isMyTurn ? "You're on the clock" : draft.status === 'paused' ? 'Paused' : 'On the clock'}</p>
          <h2>{teamName(t)}</h2>
          <p className="otc-sub">
            Round {current?.round} · Pick {current?.pick_in_round} · #{current?.overall} overall
            <span> · {gm ? `${gm.name}${gm.autodraft ? ' (auto)' : ''}` : 'CPU'}</span>
            {gm && <span className={`dot ${room.online.has(gm.id) ? 'on' : ''}`} />}
          </p>
        </div>
        <div className={`clock ${urgent ? 'urgent' : ''} ${draft.status === 'paused' ? 'paused' : ''}`}>
          <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" className="track" /><circle cx="60" cy="60" r="52" className="prog" style={{ strokeDashoffset: 327 * (1 - pct) }} /></svg>
          <span>{draft.status === 'paused' ? '❚❚' : fmtClock(remainingMs)}</span>
        </div>
      </div>
      <div className="hero-strip">
        {lastP && (
          <button className="last-pick" onClick={() => onOpen(lastP.pid)}>
            <span className="lp-k">Last pick · #{last.overall}</span>
            <span className="lp-v"><TeamLogo team={teamMap.get(last.team_abbr)} size={22} /><b>{lastP.first} {lastP.last}</b><PosChip pos={lastP.pos} /><GradeBadge grade={lastP.grade} size="sm" /></span>
          </button>
        )}
        <div className="upnext">
          <span className="lp-k">Up next</span>
          <div className="un-list">
            {nextUp.map((pk) => { const tt = teamMap.get(pk.team_abbr); return (
              <div key={pk.overall} className={`un ${room.myTeams.includes(pk.team_abbr) ? 'mine' : ''}`} title={`#${pk.overall} ${tt?.abbr}`}>
                <TeamLogo team={tt} size={26} /><small>{pk.overall}</small>
                {pk.pick_in_round === 1 && <i className="rd">R{pk.round}</i>}
              </div>
            ) })}
          </div>
        </div>
        <div className="progress-mini">
          <span className="lp-k">Progress</span>
          <b>{room.made.length}<small>/{room.picks.length}</small></b>
          <div className="pm-bar"><i style={{ width: `${(room.made.length / Math.max(1, room.picks.length)) * 100}%` }} /></div>
          <small className="muted">Round {current?.round} of {draft.rounds} · {roundSize} per round</small>
        </div>
      </div>
    </section>
  )
}
