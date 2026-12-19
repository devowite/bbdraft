import { useEffect, useRef, useState } from 'react'
import { GradeBadge, PosChip, TeamLogo, useToast } from './ui'
import { rpc } from '../lib/supabase'

export function QueuePanel({ room, queue, setQueue, onOpen, autodraft, setAutodraft, seat, canDraft, onDraft }) {
  const [dragIdx, setDragIdx] = useState(null)
  const list = queue.map((pid) => room.playerMap.get(pid)).filter((p) => p && !p.pick)
  const move = (from, to) => {
    if (from === to || to < 0 || to >= list.length) return
    const ids = list.map((p) => p.pid)
    const [x] = ids.splice(from, 1); ids.splice(to, 0, x)
    setQueue(ids)
  }
  return (
    <div className="queue">
      <div className="side-h">
        <b>My shortlist</b>
        <span className="muted">{list.length}</span>
      </div>
      {seat && (
        <label className="auto-toggle" title="When on, your picks are made automatically from your shortlist">
          <input type="checkbox" checked={autodraft} onChange={(e) => setAutodraft(e.target.checked)} />
          <span className="sw" /> Auto-draft {autodraft ? 'on' : 'off'}
        </label>
      )}
      {!list.length && <p className="muted tiny pad-s">Star players to build your shortlist. If your clock runs out, the top available player here is drafted for you.</p>}
      <ol className="qlist">
        {list.map((p, i) => (
          <li key={p.pid} draggable
            onDragStart={() => setDragIdx(i)} onDragOver={(e) => e.preventDefault()}
            onDrop={() => { move(dragIdx, i); setDragIdx(null) }}
            className={dragIdx === i ? 'dragging' : ''}>
            <span className="qn">{i + 1}</span>
            <PosChip pos={p.pos} />
            <button className="qname" onClick={() => onOpen(p.pid)}>{p.first?.[0]}. {p.last}</button>
            <GradeBadge grade={p.grade} size="sm" />
            <span className="qctl">
              {canDraft && i === 0 ? <button className="btn btn-draft btn-xs" onClick={() => onDraft(p.pid)}>Draft</button> : (
                <>
                  <button className="icon-btn xs" onClick={() => move(i, i - 1)} aria-label="Move up">▲</button>
                  <button className="icon-btn xs" onClick={() => move(i, i + 1)} aria-label="Move down">▼</button>
                </>
              )}
              <button className="icon-btn xs" onClick={() => setQueue(queue.filter((x) => x !== p.pid))} aria-label="Remove">✕</button>
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

export function FeedPanel({ room, seat, onOpen }) {
  const [tab, setTab] = useState('picks')
  const [text, setText] = useState('')
  const toast = useToast()
  const end = useRef(null)
  const chats = room.messages
  const [seen, setSeen] = useState(0)
  useEffect(() => { if (tab === 'chat') { end.current?.scrollIntoView({ block: 'end' }); setSeen(chats.length) } }, [chats.length, tab])
  const unread = tab === 'chat' ? 0 : chats.filter((m) => m.kind === 'chat').length - chats.slice(0, seen).filter((m) => m.kind === 'chat').length

  async function send(e) {
    e.preventDefault()
    if (!text.trim() || !seat) return
    const body = text; setText('')
    try { await rpc('send_message', { p_token: seat.token, p_body: body }) } catch (err) { toast(err.message, 'error'); setText(body) }
  }

  return (
    <div className="feed">
      <div className="seg sm full">
        <button className={tab === 'picks' ? 'on' : ''} onClick={() => setTab('picks')}>Pick log</button>
        <button className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}>Chat{unread > 0 && <i className="dot-n">{unread}</i>}</button>
      </div>
      {tab === 'picks' ? (
        <div className="feed-list">
          {!room.made.length && <p className="muted tiny pad-s">No picks yet.</p>}
          {room.made.slice(0, 80).map((pk) => {
            const t = room.teamMap.get(pk.team_abbr); const p = room.playerMap.get(pk.player_pid)
            if (!p) return null
            return (
              <button key={pk.overall} className="fl-item" onClick={() => onOpen(p.pid)} style={{ '--tc': t?.primary_color }}>
                <span className="fl-no">{pk.overall}</span>
                <TeamLogo team={t} size={24} />
                <span className="fl-txt"><b>{p.first} {p.last}</b><small>{t?.abbr} · Rd {pk.round}, pick {pk.pick_in_round}{pk.auto ? ' · auto' : ''}</small></span>
                <PosChip pos={p.pos} /><GradeBadge grade={p.grade} size="sm" />
              </button>
            )
          })}
        </div>
      ) : (
        <>
          <div className="feed-list chat">
            {chats.map((m) => m.kind === 'system'
              ? <div key={m.id} className="msg sys">{m.body}</div>
              : <div key={m.id} className={`msg ${m.participant_id === seat?.participant_id ? 'mine' : ''}`}><b>{m.name}</b><span>{m.body}</span></div>)}
            <div ref={end} />
          </div>
          {seat ? (
            <form className="chat-form" onSubmit={send}>
              <input value={text} maxLength={500} placeholder="Talk some trash…" onChange={(e) => setText(e.target.value)} />
              <button className="btn btn-primary btn-sm" disabled={!text.trim()}>Send</button>
            </form>
          ) : <p className="muted tiny pad-s">Join the room to chat.</p>}
        </>
      )}
    </div>
  )
}
