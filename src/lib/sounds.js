// Small WebAudio sound kit. No audio files; everything is synthesized.
let ac
let bus
const ctx = () => {
  ac = ac || new (window.AudioContext || window.webkitAudioContext)()
  if (ac.state === 'suspended') ac.resume().catch(() => {})
  if (!bus) {
    bus = ac.createGain(); bus.gain.value = 0.6
    const comp = ac.createDynamicsCompressor()
    bus.connect(comp); comp.connect(ac.destination)
  }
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

function tone(freq, start, dur, { type = 'triangle', vol = 0.2, attack = 0.01, hold = 0, to, lp } = {}) {
  const a = ctx(), o = a.createOscillator(), g = a.createGain()
  const t = a.currentTime + start
  o.type = type; o.frequency.setValueAtTime(freq, t)
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(vol, t + attack)
  g.gain.setValueAtTime(vol, t + attack + hold)
  g.gain.exponentialRampToValueAtTime(0.0008, t + dur)
  o.connect(g)
  if (lp) { const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; g.connect(f); f.connect(bus) } else g.connect(bus)
  o.start(t); o.stop(t + dur + 0.05)
}

function noise(start, dur, { vol = 0.3, hp, freq, kind, q = 0.8, attack = 0.005, decay = true } = {}) {
  const a = ctx()
  const len = Math.max(1, Math.floor(a.sampleRate * dur))
  const buf = a.createBuffer(1, len, a.sampleRate), data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (decay ? Math.pow(1 - i / len, 2) : 1)
  const src = a.createBufferSource(); src.buffer = buf
  const f = a.createBiquadFilter(); f.type = kind || (hp ? 'highpass' : 'bandpass'); f.frequency.value = hp || freq || 2500; f.Q.value = q
  const g = a.createGain(); const t = a.currentTime + start
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack)
  src.connect(f).connect(g).connect(bus)
  src.start(t)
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

// pick reveal, built like the franchise hub's Inferno opening:
// a sub-bass drone that rises under the build-up, heavy thumps on each beat, then a goal-horn slam.
const thump = (v = 0.95) => {
  tone(92, 0, 0.42, { type: 'sine', to: 34, vol: v * 0.7, attack: 0.008 })
  noise(0, 0.08, { freq: 260, kind: 'lowpass', vol: 0.25 * v })
}
const horn = (d = 2.2) => {
  for (const [f, v] of [[146.8, 0.2], [185, 0.17], [220, 0.15], [293.7, 0.1], [147.6, 0.14]]) {
    tone(f, 0, d, { type: 'sawtooth', vol: v, attack: 0.05, hold: d * 0.72, lp: 1500 })
  }
  noise(0, d, { freq: 420, vol: 0.06, attack: 0.1, decay: false })
}
export const playRevealDrone = guard((seconds = 4.2) => {
  tone(44, 0, seconds, { type: 'sine', vol: 0.32, attack: 1.2, hold: seconds * 0.5, to: 70 })
  tone(88, 0.4, seconds - 0.4, { type: 'sine', vol: 0.07, attack: 1.4, hold: seconds * 0.4, to: 140 })
})
export const playRevealBeat = guard(() => thump(0.95))
export const playRevealSlam = guard(() => { horn(); thump(1) })
