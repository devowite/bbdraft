import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, rpc, publicUrl } from './supabase'
import { contractInfo, gradeFromPct, poolPercentiles } from './roster'
import { assignArchetypes } from './archetypes'

async function fetchAll(table, draftId, order) {
  const out = []
  for (let from = 0; ; from += 1000) {
    let q = supabase.from(table).select('*').eq('draft_id', draftId).range(from, from + 999)
    if (order) q = q.order(order)
    const { data, error } = await q
    if (error) throw error
    out.push(...data)
    if (data.length < 1000) break
  }
  return out
}

export function useDraftRoom(code, seat) {
  const [draft, setDraft] = useState(null)
  const [teams, setTeams] = useState([])
  const [players, setPlayers] = useState([])
  const [picks, setPicks] = useState([])
  const [participants, setParticipants] = useState([])
  const [messages, setMessages] = useState([])
  const [online, setOnline] = useState(new Set())
  const [me, setMe] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const offset = useRef(0)
  const draftId = draft?.id

  const syncClock = useCallback(async () => {
    const t0 = Date.now()
    try {
      const now = await rpc('server_time')
      const t1 = Date.now()
      offset.current = new Date(now).getTime() - (t0 + t1) / 2
    } catch {}
  }, [])

  // initial load
  useEffect(() => {
    let dead = false
    ;(async () => {
      setLoading(true)
      const { data, error } = await supabase.from('drafts').select('*').eq('code', code.toUpperCase()).maybeSingle()
      if (dead) return
      if (error || !data) { setError('No draft room found with that code.'); setLoading(false); return }
      setDraft(data)
      const [t, p, pk, pa, m] = await Promise.all([
        fetchAll('draft_teams', data.id, 'order_pos'),
        fetchAll('players', data.id, 'pid'),
        fetchAll('picks', data.id, 'overall'),
        fetchAll('participants', data.id, 'joined_at'),
        supabase.from('messages').select('*').eq('draft_id', data.id).order('id', { ascending: false }).limit(150).then((r) => r.data || []),
      ])
      if (dead) return
      setTeams(t); setPlayers(p); setPicks(pk); setParticipants(pa); setMessages(m.reverse())
      syncClock()
      setLoading(false)
    })()
    return () => { dead = true }
  }, [code, syncClock])

  // who am I
  const refreshMe = useCallback(async () => {
    if (!seat?.token) { setMe(null); return }
    try {
      const r = await rpc('whoami', { p_token: seat.token })
      setMe(r)
    } catch (e) {
      if (e.code === 'BAD_TOKEN') setMe({ invalid: true })
    }
  }, [seat?.token])
  useEffect(() => { refreshMe() }, [refreshMe])

  const refetch = useCallback(async (what) => {
    if (!draftId) return
    if (what.includes('teams')) fetchAll('draft_teams', draftId, 'order_pos').then(setTeams)
    if (what.includes('picks')) fetchAll('picks', draftId, 'overall').then(setPicks)
    if (what.includes('participants')) fetchAll('participants', draftId, 'joined_at').then(setParticipants)
    if (what.includes('draft')) supabase.from('drafts').select('*').eq('id', draftId).single().then((r) => r.data && setDraft(r.data))
  }, [draftId])

  // realtime
  useEffect(() => {
    if (!draftId) return
    const f = `draft_id=eq.${draftId}`
    const ch = supabase.channel(`room:${draftId}`, { config: { presence: { key: seat?.participant_id || `anon-${Math.random()}` } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'drafts', filter: `id=eq.${draftId}` }, (pl) => {
        if (pl.new?.id) {
          setDraft((old) => {
            if (old && (pl.new.status === 'lobby' && old.status !== 'lobby')) refetch(['picks'])
            if (old && old.status === 'lobby' && pl.new.status !== 'lobby') refetch(['picks'])
            return pl.new
          })
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'picks', filter: f }, (pl) => {
        if (pl.eventType === 'INSERT' || pl.eventType === 'UPDATE') {
          setPicks((old) => {
            const i = old.findIndex((x) => x.overall === pl.new.overall)
            if (i < 0) return [...old, pl.new].sort((a, b) => a.overall - b.overall)
            const n = old.slice(); n[i] = pl.new; return n
          })
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_teams', filter: f }, (pl) => {
        if (pl.new?.abbr) setTeams((old) => old.map((t) => (t.abbr === pl.new.abbr ? pl.new : t)).sort((a, b) => a.order_pos - b.order_pos))
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'participants', filter: f }, () => refetch(['participants']))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: f }, (pl) => {
        setMessages((old) => (old.some((m) => m.id === pl.new.id) ? old : [...old.slice(-299), pl.new]))
        if (pl.new.kind === 'system') { refetch(['participants', 'teams']); refreshMe() }
      })
      .on('presence', { event: 'sync' }, () => {
        setOnline(new Set(Object.keys(ch.presenceState())))
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          refetch(['draft', 'picks', 'teams', 'participants'])
          if (seat?.participant_id) ch.track({ at: Date.now() })
        }
      })
    return () => { supabase.removeChannel(ch) }
  }, [draftId, seat?.participant_id, refetch, refreshMe])

  // heartbeat + clock resync
  useEffect(() => {
    if (!seat?.token) return
    const t = setInterval(() => { rpc('heartbeat', { p_token: seat.token }).catch(() => {}); syncClock() }, 30000)
    return () => clearInterval(t)
  }, [seat?.token, syncClock])

  // nudge the server clock when a pick or a scheduled start is due
  const [nowTick, setNowTick] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNowTick(Date.now()), 250); return () => clearInterval(t) }, [])
  const serverNow = nowTick + offset.current
  const lastNudge = useRef(0)
  useEffect(() => {
    if (!draft) return
    const due =
      (draft.status === 'live' && draft.pick_deadline && new Date(draft.pick_deadline).getTime() <= serverNow) ||
      (draft.status === 'lobby' && draft.scheduled_at && new Date(draft.scheduled_at).getTime() <= serverNow)
    if (due && Date.now() - lastNudge.current > 1200) {
      lastNudge.current = Date.now()
      rpc('tick', { p_draft: draft.id }).catch(() => {})
    }
  }, [draft, serverNow])

  // archetypes and grades depend only on the pool, not on picks
  const pool = useMemo(() => {
    const pcts = poolPercentiles(players)
    const withPct = players.map((p) => ({ ...p, pct: pcts.get(p.pid) ?? 50 }))
    return { pcts, arch: assignArchetypes(withPct) }
  }, [players])

  // ---------- derived ----------
  const derived = useMemo(() => {
    const teamMap = new Map(teams.map((t) => [t.abbr, { ...t, logoUrl: t.logo && draft?.asset_base ? `${draft.asset_base}/logos/${t.logo}` : null }]))
    const takenBy = new Map()
    for (const pk of picks) if (pk.player_pid != null) takenBy.set(pk.player_pid, pk)
    const enriched = players.map((p) => {
      const pct = pool.pcts.get(p.pid) ?? 50
      return { ...p, pct, grade: gradeFromPct(pct), arch: pool.arch.get(p.pid), contract: contractInfo({ ...p.data, age: p.age }, p.ovr), pick: takenBy.get(p.pid) || null }
    })
    const playerMap = new Map(enriched.map((p) => [p.pid, p]))
    const current = picks.find((p) => p.overall === draft?.current_pick) || null
    const myTeams = me?.participant_id ? teams.filter((t) => t.participant_id === me.participant_id).map((t) => t.abbr) : []
    const isMyTurn = !!(current && draft?.status === 'live' && myTeams.includes(current.team_abbr))
    const upcoming = picks.filter((p) => p.player_pid == null && p.overall >= (draft?.current_pick || 0))
    const made = picks.filter((p) => p.player_pid != null).sort((a, b) => b.overall - a.overall)
    const partMap = new Map(participants.map((p) => [p.id, p]))
    return { teamMap: teamMap, playerMap, players: enriched, current, myTeams, isMyTurn, upcoming, made, partMap }
  }, [teams, players, picks, draft, me, participants, pool])

  const remainingMs = useMemo(() => {
    if (!draft) return null
    if (draft.status === 'live' && draft.pick_deadline) return Math.max(0, new Date(draft.pick_deadline).getTime() - serverNow)
    if (draft.status === 'paused') return draft.paused_remaining_ms
    if (draft.status === 'lobby' && draft.scheduled_at) return Math.max(0, new Date(draft.scheduled_at).getTime() - serverNow)
    return null
  }, [draft, serverNow])

  return {
    loading, error, draft, teams, players: derived.players, picks, participants, messages, online, me,
    ...derived, remainingMs, serverNow, refreshMe, refetch,
    zipUrl: draft ? publicUrl(`${draft.id}/roster.zip`) : null,
  }
}
