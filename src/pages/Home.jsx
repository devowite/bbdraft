import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Brand } from '../components/ui'

export default function Home() {
  const [code, setCode] = useState('')
  const nav = useNavigate()
  const go = (e) => {
    e.preventDefault()
    const c = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (c.length >= 4) nav(`/d/${c}`)
  }
  return (
    <div className="home">
      <div className="home-ice" aria-hidden>
        <div className="rink-line red" /><div className="rink-line blue l" /><div className="rink-line blue r" />
        <div className="rink-circle" />
      </div>
      <header className="home-top"><Brand /></header>
      <main className="home-main">
        <p className="eyebrow">Online Franchise · Live Draft</p>
        <h1>Run your league's draft<br /><span>like it's on TV.</span></h1>
        <p className="lede">
          Upload your Barnburners roster file, invite your GMs with one code, and draft every player in real time —
          pick clock, draft board, shortlists and auto-pick included. When it's over, download a roster file ready to import.
        </p>
        <div className="home-cards">
          <Link to="/create" className="home-card create">
            <span className="hc-kicker">Commissioner</span>
            <span className="hc-title">Create a draft</span>
            <span className="hc-sub">Upload a roster .zip, set the clock, schedule or start when ready.</span>
            <span className="hc-go">Start setup →</span>
          </Link>
          <form className="home-card join" onSubmit={go}>
            <span className="hc-kicker">GM</span>
            <span className="hc-title">Join with a code</span>
            <input
              className="code-input" value={code} maxLength={8} placeholder="ABC123" autoCapitalize="characters"
              onChange={(e) => setCode(e.target.value.toUpperCase())} aria-label="Draft code"
            />
            <button className="btn btn-primary btn-block" disabled={code.trim().length < 4}>Enter draft room</button>
          </form>
        </div>
        <ol className="home-steps">
          <li><b>1</b><span>Export your roster in game: Locker Room → Rosters → Export, then zip the folder.</span></li>
          <li><b>2</b><span>Create the draft and share the 6-character code with your league.</span></li>
          <li><b>3</b><span>GMs claim their clubs. Unclaimed clubs draft automatically.</span></li>
          <li><b>4</b><span>Download the drafted roster file and pick it on CLUBS when you start the online league.</span></li>
        </ol>
      </main>
      <footer className="home-foot">Fan-made tool for Barnburners. Not affiliated with the game's developer.</footer>
    </div>
  )
}
