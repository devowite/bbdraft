import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Brand, TeamLogo, fmtSeconds, teamName, useToast } from '../components/ui'
import { parseRosterZip, poolPercentiles } from '../lib/roster'
import { assignArchetypes } from '../lib/archetypes'
import { BUCKET, publicUrl, rpc, setSeat, supabase } from '../lib/supabase'

// Storage bucket's per-file limit (Supabase). Keep in step with storage.buckets.file_size_limit.
const MAX_STORED_ZIP = 50 * 1024 * 1024
const mb = (n) => (n / 1024 / 1024).toFixed(1)

const TIMERS = [30, 60, 90, 120, 180, 300, 600, 3600, 28800]

export default function Create() {
  const toast = useToast()
  const nav = useNavigate()
  const [step, setStep] = useState(0)
  const [file, setFile] = useState(null)
  const [roster, setRoster] = useState(null)
  const [parsing, setParsing] = useState(false)
  const [included, setIncluded] = useState({})
  const [name, setName] = useState('')
  const [pickSeconds, setPickSeconds] = useState(90)
  const [customTimer, setCustomTimer] = useState('')
  const [rounds, setRounds] = useState(null)
  const [orderType, setOrderType] = useState('snake')
  const [orderMode, setOrderMode] = useState('random')
  const [cpuMode, setCpuMode] = useState('auto')
  const [reveal, setReveal] = useState(true)
  const [startMode, setStartMode] = useState('manual')
  const [startAt, setStartAt] = useState('')
  const [adminName, setAdminName] = useState('')
  const [adminTeam, setAdminTeam] = useState('')
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)

  const logoUrls = useMemo(() => {
    if (!roster) return {}
    return Object.fromEntries(Object.entries(roster.logoBlobs).map(([k, b]) => [k, URL.createObjectURL(b)]))
  }, [roster])
  const teamsIn = useMemo(() => (roster ? roster.teams.filter((t) => included[t.abbr]) : []), [roster, included])
  const defaultRounds = roster && teamsIn.length ? Math.max(1, Math.min(60, Math.floor(roster.players.length / teamsIn.length))) : 13
  const effRounds = rounds ?? defaultRounds
  const totalPicks = effRounds * teamsIn.length
  const evenRounds = roster && teamsIn.length ? Math.floor(roster.players.length / teamsIn.length) : 0
  const overRounds = roster && effRounds > evenRounds
  const perClub = roster && teamsIn.length ? roster.players.length / teamsIn.length : 0
  const shortRosters = roster && teamsIn.length && perClub < 23
  const ShortNotice = () => shortRosters ? (
    <div className="notice">
      <b>Not enough players for full rosters</b>
      <p>{roster.players.length} players across {teamsIn.length} clubs is about {Math.floor(perClub)} per club. A full Barnburners roster is 23 (14 F, 7 D, 2 G).
        After the draft, the game generates players to fill every remaining spot when the league starts. Their ratings and positions are
        out of this tool's control, so final team strength can't be guaranteed.</p>
    </div>
  ) : null

  async function onFile(f) {
    if (!f) return
    setParsing(true)
    try {
      const r = await parseRosterZip(f)
      setFile(f); setRoster(r)
      setIncluded(Object.fromEntries(r.teams.map((t) => [t.abbr, true])))
      if (!name) setName(r.rosterName && r.rosterName !== 'My Roster' ? `${r.rosterName} Draft` : 'Online Franchise Draft')
      setRounds(null)
      setStep(1)
    } catch (e) {
      toast(e.message || 'Could not read that file.', 'error')
    } finally { setParsing(false) }
  }

  const counts = useMemo(() => {
    if (!roster) return null
    const c = { F: 0, D: 0, G: 0, byTeam: {} }
    for (const p of roster.players) {
      const g = p.pos === 'G' ? 'G' : p.pos === 'LD' || p.pos === 'RD' ? 'D' : 'F'
      c[g]++
      c.byTeam[p.orig_abbr] = (c.byTeam[p.orig_abbr] || 0) + 1
    }
    return c
  }, [roster])

  async function create() {
    if (!adminName.trim()) { toast('Enter your name.', 'error'); return }
    if (teamsIn.length < 2) { toast('Include at least two teams.', 'error'); return }
    if (startMode === 'scheduled' && (!startAt || new Date(startAt) <= new Date())) { toast('Pick a start time in the future.', 'error'); return }
    setBusy(true)
    try {
      const id = crypto.randomUUID()
      const up = async (path, blob, type) => {
        const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false })
        if (error) throw new Error(`Upload failed: ${error.message}`)
      }
      // Big roster mods can exceed the storage limit. The draft still works; the export then asks for the original file locally.
      let zipStored = file.size <= MAX_STORED_ZIP
      if (zipStored) {
        try { await up(`${id}/roster.zip`, file, 'application/zip') } catch (e) {
          if (/exceeded|too large|maximum|413/i.test(e.message)) zipStored = false; else throw e
        }
      }
      if (!zipStored) toast('Roster file is too big to store online. At the end, choose it from your computer to build the drafted roster.', 'info')
      const logoNames = {}
      await Promise.all(teamsIn.map(async (t) => {
        const b = roster.logoBlobs[t.abbr]
        if (!b) return
        const fname = `${t.abbr.toLowerCase()}.png`
        await up(`${id}/logos/${fname}`, b, 'image/png')
        logoNames[t.abbr] = fname
      }))
      let order = teamsIn.map((t) => t.abbr)
      if (orderMode === 'random') order = order.map((a) => [Math.random(), a]).sort((a, b) => a[0] - b[0]).map((x) => x[1])
      const teamsPayload = teamsIn.map((t) => ({
        abbr: t.abbr, city: t.city, nick: t.nick, conference: t.conference, division: t.division,
        primary: t.primary, secondary: t.secondary, tertiary: t.tertiary,
        logo: logoNames[t.abbr] || null, order_pos: order.indexOf(t.abbr) + 1,
      }))
      const pcts = poolPercentiles(roster.players)
      const arch = assignArchetypes(roster.players.map((p) => ({ ...p, pct: pcts.get(p.pid) })))
      const playersPayload = roster.players.map((p) => ({
        arch: arch.get(p.pid)?.id || null,
        pid: p.pid, first: p.first, last: p.last, pos: p.pos, age: p.age, ovr: p.ovr, orig_abbr: p.orig_abbr,
        data: Object.fromEntries(Object.entries(p.data).filter(([, v]) => v !== '' && v != null)),
      }))
      const assetBase = publicUrl(id)
      const res = await rpc('create_draft', {
        p_id: id, p_name: name.trim() || 'Online Franchise Draft',
        p_settings: {
          pick_seconds: pickSeconds, rounds: effRounds, order_type: orderType, cpu_mode: cpuMode, reveal_picks: reveal,
          scheduled_at: startMode === 'scheduled' ? new Date(startAt).toISOString() : '',
          roster_name: roster.rosterName,
        },
        p_teams: teamsPayload, p_players: playersPayload,
        p_admin_name: adminName.trim(), p_admin_team: adminTeam || null, p_asset_base: assetBase,
      })
      setSeat(res.code, { token: res.token, participant_id: res.participant_id, name: adminName.trim() })
      nav(`/d/${res.code}?created=1`)
    } catch (e) {
      toast(e.message || 'Something went wrong creating the draft.', 'error')
      setBusy(false)
    }
  }

  const steps = ['Roster file', 'Clubs', 'Draft rules', 'You']

  return (
    <div className="setup">
      <header className="setup-top">
        <Brand small />
        <div className="stepper">
          {steps.map((s, i) => (
            <button key={s} className={`step ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`} disabled={i > 0 && !roster} onClick={() => setStep(i)}>
              <span>{i + 1}</span>{s}
            </button>
          ))}
        </div>
      </header>

      <main className="setup-main">
        {step === 0 && (
          <section className="panel">
            <h2>Upload your roster file</h2>
            <p className="muted">The zipped roster folder the game exports (teams.csv, players.csv, logos/). Every player in it goes into the draft pool.</p>
            <label
              className={`drop ${drag ? 'drag' : ''} ${parsing ? 'busy' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); onFile(e.dataTransfer.files[0]) }}
            >
              <input type="file" accept=".zip,application/zip" hidden onChange={(e) => onFile(e.target.files[0])} />
              <div className="drop-icon">⬆</div>
              <div className="drop-title">{parsing ? 'Reading roster…' : roster ? file.name : 'Drop roster .zip here'}</div>
              <div className="muted">{roster ? 'Click to choose a different file' : 'or click to browse'}</div>
            </label>
            {roster && file.size > MAX_STORED_ZIP && (
              <div className="notice">
                <b>Large roster file ({mb(file.size)} MB)</b>
                <p>That's fine for drafting. It's too big to keep online, though, so when the draft is over you'll choose this same file
                  from your computer to build the drafted roster file. Keep it somewhere handy.</p>
              </div>
            )}
            {roster && counts && (
              <div className="stat-row">
                <div className="stat"><b>{roster.players.length}</b><span>players</span></div>
                <div className="stat"><b>{roster.teams.length}</b><span>clubs</span></div>
                <div className="stat"><b>{counts.F}</b><span>forwards</span></div>
                <div className="stat"><b>{counts.D}</b><span>defense</span></div>
                <div className="stat"><b>{counts.G}</b><span>goalies</span></div>
              </div>
            )}
            <div className="setup-nav"><span /><button className="btn btn-primary" disabled={!roster} onClick={() => setStep(1)}>Next: clubs →</button></div>
          </section>
        )}

        {step === 1 && roster && (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Clubs in the draft</h2>
                <p className="muted">{teamsIn.length} of {roster.teams.length} clubs drafting. Turn off any club that isn't in your league.</p>
              </div>
              <div className="row gap">
                <button className="btn btn-ghost" onClick={() => setIncluded(Object.fromEntries(roster.teams.map((t) => [t.abbr, true])))}>All</button>
                <button className="btn btn-ghost" onClick={() => setIncluded(Object.fromEntries(roster.teams.map((t) => [t.abbr, (counts.byTeam[t.abbr] || 0) > 0])))}>Only clubs with players</button>
              </div>
            </div>
            <div className="club-grid">
              {roster.teams.map((t) => {
                const on = !!included[t.abbr]
                const logoUrl = logoUrls[t.abbr] || null
                return (
                  <button key={t.abbr} className={`club ${on ? 'on' : ''}`} style={{ '--tc': t.primary }} onClick={() => setIncluded((x) => ({ ...x, [t.abbr]: !on }))}>
                    <TeamLogo team={{ ...t, logoUrl, primary_color: t.primary, secondary_color: t.secondary }} size={40} />
                    <div className="club-txt">
                      <b>{teamName(t)}</b>
                      <span>{t.abbr} · {t.conference} {t.division} · {counts.byTeam[t.abbr] || 0} players</span>
                    </div>
                    <span className="check">{on ? '✓' : ''}</span>
                  </button>
                )
              })}
            </div>
            <ShortNotice />
            <div className="setup-nav">
              <button className="btn btn-ghost" onClick={() => setStep(0)}>← Back</button>
              <button className="btn btn-primary" disabled={teamsIn.length < 2} onClick={() => setStep(2)}>Next: draft rules →</button>
            </div>
          </section>
        )}

        {step === 2 && roster && (
          <section className="panel">
            <h2>Draft rules</h2>
            <div className="form-grid">
              <label className="field span2">
                <span>League / draft name</span>
                <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
              </label>

              <div className="field span2">
                <span>Pick clock</span>
                <div className="seg wrap">
                  {TIMERS.map((s) => (
                    <button key={s} className={pickSeconds === s ? 'on' : ''} onClick={() => { setPickSeconds(s); setCustomTimer('') }}>{fmtSeconds(s)}</button>
                  ))}
                  <input className="seg-input" placeholder="Custom sec" value={customTimer} inputMode="numeric"
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, ''); setCustomTimer(v)
                      const n = parseInt(v); if (n >= 10 && n <= 86400) setPickSeconds(n)
                    }} />
                </div>
                <small className="muted">Each GM gets {fmtSeconds(pickSeconds)} per pick. When the clock runs out, the top player on their shortlist is taken (or the best fit available).</small>
              </div>

              <label className="field">
                <span>Rounds</span>
                <input type="number" min={1} max={60} value={effRounds} onChange={(e) => setRounds(Math.max(1, Math.min(60, parseInt(e.target.value) || 1)))} />
                <small className="muted">{totalPicks} picks for {roster.players.length} players. {evenRounds} round{evenRounds === 1 ? '' : 's'} gives every club the same number of players.</small>
              </label>

              <div className="field">
                <span>Order format</span>
                <div className="seg">
                  <button className={orderType === 'snake' ? 'on' : ''} onClick={() => setOrderType('snake')}>Snake</button>
                  <button className={orderType === 'linear' ? 'on' : ''} onClick={() => setOrderType('linear')}>Straight</button>
                </div>
                <small className="muted">{orderType === 'snake' ? 'Order reverses every round.' : 'Same order every round.'}</small>
              </div>

              <div className="field">
                <span>First-round order</span>
                <div className="seg">
                  <button className={orderMode === 'random' ? 'on' : ''} onClick={() => setOrderMode('random')}>Random</button>
                  <button className={orderMode === 'file' ? 'on' : ''} onClick={() => setOrderMode('file')}>As listed</button>
                </div>
                <small className="muted">You can drag to reorder in the lobby before starting.</small>
              </div>

              <div className="field">
                <span>Clubs without a GM</span>
                <div className="seg">
                  <button className={cpuMode === 'auto' ? 'on' : ''} onClick={() => setCpuMode('auto')}>Auto-pick fast</button>
                  <button className={cpuMode === 'timer' ? 'on' : ''} onClick={() => setCpuMode('timer')}>Use full clock</button>
                </div>
                <small className="muted">{cpuMode === 'auto' ? 'CPU clubs pick after 3 seconds.' : 'CPU clubs wait out the clock so you can pick for them.'}</small>
              </div>

              {overRounds && (
                <div className="warn span2">
                  <span className="warn-icon">!</span>
                  <div>
                    <b>{effRounds} rounds is more than this player pool can fill evenly</b>
                    <p>{effRounds} rounds × {teamsIn.length} clubs = {totalPicks} picks, but there are only {roster.players.length} players.
                      The draft will end at pick {roster.players.length}, so {totalPicks - roster.players.length} pick{totalPicks - roster.players.length === 1 ? '' : 's'} go unused
                      and some clubs finish with fewer players than others. Use {evenRounds} rounds to keep it even.</p>
                    <button className="btn btn-sm btn-secondary" onClick={() => setRounds(evenRounds)}>Set to {evenRounds} rounds</button>
                  </div>
                </div>
              )}
              <div className="span2"><ShortNotice /></div>

              <div className="field span2">
                <span>Pick reveal</span>
                <div className="seg">
                  <button className={reveal ? 'on' : ''} onClick={() => setReveal(true)}>Suspense reveal, first 10 picks</button>
                  <button className={!reveal ? 'on' : ''} onClick={() => setReveal(false)}>Off</button>
                </div>
                <small className="muted">{reveal ? 'Each top-10 pick gets a drumroll build-up before the player is shown to the room.' : 'Every pick is shown right away.'}</small>
              </div>

              <div className="field span2">
                <span>Start</span>
                <div className="seg">
                  <button className={startMode === 'manual' ? 'on' : ''} onClick={() => setStartMode('manual')}>I'll start it manually</button>
                  <button className={startMode === 'scheduled' ? 'on' : ''} onClick={() => setStartMode('scheduled')}>Schedule a time</button>
                </div>
                {startMode === 'scheduled' && (
                  <input type="datetime-local" className="mt" value={startAt} onChange={(e) => setStartAt(e.target.value)} />
                )}
                <small className="muted">{startMode === 'scheduled' ? `Starts automatically at this time (${Intl.DateTimeFormat().resolvedOptions().timeZone}). You can still start early.` : 'Start from the lobby when everyone is in.'}</small>
              </div>
            </div>
            <div className="setup-nav">
              <button className="btn btn-ghost" onClick={() => setStep(1)}>← Back</button>
              <button className="btn btn-primary" onClick={() => setStep(3)}>Next →</button>
            </div>
          </section>
        )}

        {step === 3 && roster && (
          <section className="panel">
            <h2>You're the commissioner</h2>
            <p className="muted">You can reassign clubs, pause, undo picks and export the results. Pick your own club or just run the room.</p>
            <div className="form-grid">
              <label className="field">
                <span>Your name</span>
                <input value={adminName} maxLength={40} placeholder="e.g. Devon" onChange={(e) => setAdminName(e.target.value)} autoFocus />
              </label>
              <label className="field">
                <span>Your club</span>
                <select value={adminTeam} onChange={(e) => setAdminTeam(e.target.value)}>
                  <option value="">No club — commissioner only</option>
                  {teamsIn.map((t) => <option key={t.abbr} value={t.abbr}>{teamName(t)} ({t.abbr})</option>)}
                </select>
              </label>
            </div>
            <div className="summary">
              <div><span>Draft</span><b>{name}</b></div>
              <div><span>Clubs</span><b>{teamsIn.length}</b></div>
              <div className={overRounds ? 'sum-warn' : ''}><span>Rounds</span><b>{effRounds} · {orderType === 'snake' ? 'snake' : 'straight'}{overRounds ? ' ⚠' : ''}</b></div>
              <div><span>Clock</span><b>{fmtSeconds(pickSeconds)}</b></div>
              <div><span>Start</span><b>{startMode === 'scheduled' && startAt ? new Date(startAt).toLocaleString() : 'Manual'}</b></div>
            </div>
            <div className="setup-nav">
              <button className="btn btn-ghost" onClick={() => setStep(2)}>← Back</button>
              <button className="btn btn-primary btn-lg" disabled={busy} onClick={create}>{busy ? 'Building draft room…' : 'Create draft room'}</button>
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
