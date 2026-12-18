import { useState } from 'react'
import { Brand, TeamLogo, teamName, useToast } from './ui'
import { rpc, setSeat } from '../lib/supabase'

export default function JoinGate({ room, onJoined }) {
  const { draft, teams, teamMap, participants } = room
  const toast = useToast()
  const [name, setName] = useState('')
  const [team, setTeam] = useState('')
  const [busy, setBusy] = useState(false)
  const partName = (id) => participants.find((p) => p.id === id)?.name

  async function join(spectate) {
    if (!name.trim()) { toast('Enter your name first.', 'error'); return }
    if (!spectate && !team) { toast('Pick a club, or join as a spectator.', 'error'); return }
    setBusy(true)
    try {
      const r = await rpc('join_draft', { p_code: draft.code, p_name: name.trim(), p_team: spectate ? null : team })
      const seat = { token: r.token, participant_id: r.participant_id, name: name.trim() }
      setSeat(draft.code, seat)
      onJoined(seat)
    } catch (e) {
      toast(e.message, 'error')
      if (e.code === 'TEAM_TAKEN') { setTeam(''); room.refetch(['teams']) }
    } finally { setBusy(false) }
  }

  const conferences = [...new Set(teams.map((t) => t.conference || ''))]

  return (
    <div className="gate">
      <header className="setup-top"><Brand small /></header>
      <main className="gate-main">
        <p className="eyebrow">You're invited · Code {draft.code}</p>
        <h1 className="gate-title">{draft.name}</h1>
        <p className="muted">
          {teams.length} clubs · {draft.rounds} rounds · {draft.status === 'lobby' ? (draft.scheduled_at ? `starts ${new Date(draft.scheduled_at).toLocaleString()}` : 'waiting in the lobby') : draft.status === 'complete' ? 'draft complete' : 'draft in progress'}
        </p>

        <div className="gate-form">
          <label className="field">
            <span>Your name</span>
            <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="GM name" autoFocus />
          </label>
        </div>

        <h3 className="gate-sub">Choose your club</h3>
        {conferences.map((c) => (
          <div key={c} className="gate-conf">
            {conferences.length > 1 && <div className="conf-label">{c || 'Clubs'}</div>}
            <div className="club-grid">
              {teams.filter((t) => (t.conference || '') === c).map((t0) => {
                const t = teamMap.get(t0.abbr)
                const taken = !!t.participant_id
                return (
                  <button key={t.abbr} disabled={taken} className={`club ${team === t.abbr ? 'on' : ''} ${taken ? 'taken' : ''}`}
                    style={{ '--tc': t.primary_color }} onClick={() => setTeam(t.abbr)}>
                    <TeamLogo team={t} size={40} />
                    <div className="club-txt">
                      <b>{teamName(t)}</b>
                      <span>{taken ? `Taken by ${partName(t.participant_id) || 'a GM'}` : `${t.abbr} · open`}</span>
                    </div>
                    <span className="check">{team === t.abbr ? '✓' : ''}</span>
                  </button>
                )
              })}
            </div>
          </div>
        ))}

        <div className="gate-actions">
          <button className="btn btn-ghost" disabled={busy} onClick={() => join(true)}>Just watch</button>
          <button className="btn btn-primary btn-lg" disabled={busy || !team} onClick={() => join(false)}>
            {busy ? 'Joining…' : team ? `Join as ${teamName(teamMap.get(team))}` : 'Pick a club'}
          </button>
        </div>
      </main>
    </div>
  )
}
