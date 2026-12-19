// Small WebAudio sound kit. No audio files; everything is synthesized.
let ac
const ctx = () => {
  ac = ac || new (window.AudioContext || window.webkitAudioContext)()
  if (ac.state === 'suspended') ac.resume().catch(() => {})
  return ac
}
const KEY = 'bbdraft:muted'
export const isMuted = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export const setMuted = (m) => { try { localStorage.setItem(KEY, m ? '1' : '0') } catch {} }

// unlock audio on the first interaction so later sounds can play
if (typeof window !== 'undefined') {
  const unlock = () => { try { ctx() } catch {} window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock) }
  window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock)
}

function tone(freq, start, dur, { type = 'triangle', vol = 0.2, attack = 0.01, out } = {}) {
  const a = ctx(), o = a.createOscillator(), g = a.createGain()
  o.type = type; o.frequency.value = freq
  const t = a.currentTime + start
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(vol, t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  o.connect(g).connect(out || a.destination); o.start(t); o.stop(t + dur + 0.05)
}

function noise(start, dur, { vol = 0.3, hp = 1000, decay = true } = {}) {
  const a = ctx()
  const len = Math.max(1, Math.floor(a.sampleRate * dur))
  const buf = a.createBuffer(1, len, a.sampleRate), data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (decay ? Math.pow(1 - i / len, 2) : 1)
  const src = a.createBufferSource(); src.buffer = buf
  const f = a.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp
  const g = a.createGain(); g.gain.value = vol
  src.connect(f).connect(g).connect(a.destination)
  src.start(a.currentTime + start)
}

const guard = (fn) => (...args) => { if (isMuted()) return; try { fn(...args) } catch {} }

// your turn: two-tone chime
export const playTurn = guard(() => {
  tone(880, 0, 0.45); tone(1320, 0.18, 0.55, { vol: 0.17 })
})

// 10 seconds left: arena bell, three strikes
export const playBell = guard(() => {
  for (let i = 0; i < 3; i++) {
    const s = i * 0.32
    tone(1568, s, 0.9, { type: 'sine', vol: 0.22, attack: 0.002 })
    tone(2350, s, 0.6, { type: 'sine', vol: 0.09, attack: 0.002 })
    tone(3920, s, 0.25, { type: 'sine', vol: 0.05, attack: 0.002 })
  }
})

// draft start: organ-style rising fanfare
export const playJingle = guard(() => {
  const notes = [[392, 0, 0.16], [523, 0.16, 0.16], [659, 0.32, 0.16], [784, 0.48, 0.3], [659, 0.86, 0.14], [784, 1.0, 0.7]]
  for (const [f, s, d] of notes) {
    tone(f, s, d + 0.05, { type: 'square', vol: 0.07, attack: 0.005 })
    tone(f * 2, s, d + 0.05, { type: 'sine', vol: 0.05, attack: 0.005 })
    tone(f / 2, s, d + 0.05, { type: 'triangle', vol: 0.08, attack: 0.005 })
  }
  noise(1.0, 0.9, { vol: 0.12, hp: 5000 })
})

// pick reveal: accelerating drumroll, then a hit
export const playDrumroll = guard((seconds = 3.4) => {
  let t = 0, gap = 0.11
  while (t < seconds) {
    noise(t, 0.07, { vol: 0.12 + 0.18 * (t / seconds), hp: 700 })
    t += gap; gap = Math.max(0.035, gap * 0.95)
  }
})
export const playReveal = guard(() => {
  noise(0, 1.4, { vol: 0.35, hp: 3500 })
  tone(98, 0, 0.6, { type: 'sine', vol: 0.4, attack: 0.002 })
  tone(523, 0.02, 0.9, { type: 'square', vol: 0.05 }); tone(659, 0.02, 0.9, { type: 'square', vol: 0.05 }); tone(784, 0.02, 1.1, { type: 'square', vol: 0.05 })
})
