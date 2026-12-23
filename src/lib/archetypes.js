// Player archetypes: a plain-language read on what kind of player someone is, from his ratings
// relative to everyone else at his position group in this draft. Definitions follow the game guide.
import { groupOf } from './roster.js'

const avg = (d, ks) => ks.reduce((a, k) => a + (parseFloat(d[k]) || 0), 0) / ks.length

// Composite skills (how the guide groups what each rating does)
export const COMPOSITES = {
  SKT: (d) => avg(d, ['speed', 'agility']),                 // full-stride speed + first strides, turns, edges
  SHT: (d) => avg(d, ['wrist_shot', 'accuracy']),           // release and hitting the spot
  SLP: (d) => parseFloat(d.slap_shot) || 0,                 // slap shot power
  PAS: (d) => parseFloat(d.passing) || 0,
  HND: (d) => parseFloat(d.hands) || 0,                     // dekes, loose pucks, receiving, tips
  PHY: (d) => avg(d, ['body_check', 'toughness']),          // hitting power + taking hits, fights
  STK: (d) => parseFloat(d.stick_check) || 0,               // poke reach, harder to deke
  DIS: (d) => parseFloat(d.discipline) || 0,                // stays out of the box, keeps gloves on
  STA: (d) => parseFloat(d.stamina) || 0,                   // energy, burst, holds up late in shifts
  FO: (d) => parseFloat(d.faceoff) || 0,
  SIZE: (d) => ((parseFloat(d.height_in) || 73) - 73) / 2.5 + ((parseFloat(d.weight_lb) || 200) - 200) / 14,
}

// Prototype weights on z-scores. The best-matching prototype wins; 'min' adds a grade floor.
const F = [
  { id: 'franchise', name: 'Franchise Forward', w: { SKT: .5, SHT: .7, SLP: .3, PAS: .7, HND: .7, STK: .4, DIS: .3, STA: .3 }, minPct: 88,
    desc: 'Does everything well: skates, shoots, sets up plays and defends. Build the top line around him.' },
  { id: 'skill', w: { SHT: 1, PAS: 1, HND: 1, SKT: .4 } }, // resolved to Sniper / Playmaker / Dangler below
  { id: 'speedster', name: 'Speedster', w: { SKT: 2.2, STA: .4 },
    desc: 'Explodes off the mark and flies at full stride. Gets in on the forecheck and wins races.' },
  { id: 'two_way', name: 'Two-Way Forward', w: { STK: 1, DIS: .9, PAS: .7, SHT: .5, HND: .4, FO: .4 },
    desc: 'Contributes at both ends: pokes pucks away, stays out of the box, and still creates offense.' },
  { id: 'faceoff', name: 'Faceoff Ace', w: { FO: 2.2, DIS: .4, STK: .3 }, pos: ['C'],
    desc: 'Wins draws. Starts your possessions and takes the key defensive-zone faceoffs.' },
  { id: 'shutdown_f', name: 'Shutdown Forward', w: { STK: 1.4, DIS: 1.4, SHT: -.8, HND: -.8, FO: .4 },
    desc: 'Long reach with the stick, hard to deke, rarely takes a penalty. Kills plays, not built to score.' },
  { id: 'power_fwd', name: 'Power Forward', w: { PHY: 1.3, SLP: .8, SHT: .6, SIZE: .5 },
    desc: 'Hits hard, takes a hit, and has a heavy shot. Wins puck battles and drives the net.' },
  { id: 'heavy_shooter', name: 'Heavy Shooter', w: { SLP: 2, PHY: .4, SKT: -.4 },
    desc: 'Big slap shot from anywhere. Not quick, but dangerous with time and space.' },
  { id: 'net_front', name: 'Net-Front Presence', w: { SIZE: 1.6, PHY: .8, HND: .6, SKT: -.5 },
    desc: 'Big body that plants in front of the goalie, screens, and gets a stick on tips and rebounds.' },
  { id: 'energy', name: 'Energy Forward', w: { STA: 1.6, SKT: 1.1, SLP: -.4 },
    desc: 'Tireless skater who can burst again and again. Brings pace and forecheck pressure every shift.' },
  { id: 'grinder', name: 'Grinder', w: { PHY: 1.1, STA: 1, DIS: .3, HND: -.7, SKT: -.4 },
    desc: 'Finishes checks, outlasts opponents, does the dirty work along the boards.' },
  { id: 'enforcer', name: 'Enforcer', w: { PHY: 2, DIS: -1.4, HND: -.6, SKT: -.4 },
    desc: 'Hits hard, takes punishment, quick to drop the gloves. Protects teammates, but expect penalties.' },
]
const SKILL = {
  sniper: { id: 'sniper', name: 'Sniper', desc: 'Quick, accurate release that finds corners. Give him the puck in the slot and he finishes.' },
  playmaker: { id: 'playmaker', name: 'Playmaker', desc: 'Hard, on-the-tape passes that set up teammates. Makes the players around him better.' },
  dangler: { id: 'dangler', name: 'Dangler', desc: 'Wide, quick dekes strung together, and he picks up loose pucks from a distance. Beats defenders one on one.' },
}
const D = [
  { id: 'franchise_d', name: 'Franchise Defenseman', w: { SKT: .5, SHT: .3, SLP: .5, PAS: .7, HND: .4, PHY: .4, STK: .7, DIS: .4, STA: .4 }, minPct: 88,
    desc: 'Elite at both ends. Moves the puck, shuts down top lines, and can play big minutes.' },
  { id: 'offensive_d', name: 'Offensive Defenseman', w: { PAS: 1.2, HND: 1.1, SHT: 1, SKT: .4, PHY: -.4 },
    desc: 'Runs the power play from the point and jumps into the rush. Lighter on the defensive side.' },
  { id: 'puck_mover', name: 'Puck-Moving Defenseman', w: { SKT: 1.8, PAS: .9, STA: .3 },
    desc: 'Skates the puck out of trouble and starts the breakout. Quick to recover on defense.' },
  { id: 'two_way_d', name: 'Two-Way Defenseman', w: { STK: .9, PAS: .9, SLP: .6, PHY: .6, SKT: .5, STA: .6 },
    desc: 'Solid in all three zones with no glaring weakness. A reliable top-four partner.' },
  { id: 'shutdown_d', name: 'Shutdown Defenseman', w: { STK: 1.8, DIS: 1.4, PAS: .3 },
    desc: 'Long, quick stick and very hard to deke. Stays out of the box. Matches up against top lines.' },
  { id: 'bomber', name: 'Point Bomber', w: { SLP: 2, PHY: .6, SKT: -.3 },
    desc: 'Heavy slap shot from the blue line. A power-play weapon who can also lean on people.' },
  { id: 'stay_home', name: 'Stay-at-Home Defenseman', w: { PHY: 1.2, STK: .8, DIS: .5, HND: -.6, SKT: -.3 },
    desc: 'Keeps it simple: clears the crease, finishes checks, makes the safe play.' },
  { id: 'enforcer_d', name: 'Bruiser', w: { PHY: 2, DIS: -1, HND: -.7, SKT: -.5 },
    desc: 'Punishing hitter and willing fighter. Intimidates, but slow and prone to penalties.' },
  { id: 'workhorse_d', name: 'Workhorse Defenseman', w: { STA: 1.8, PHY: .5, STK: .3 },
    desc: 'Rarely tires. Eats minutes and holds up physically late in games.' },
]
// Goalie styles come straight from the game: a goalie's best rating sets his style.
const G_STYLE = [
  ['reflexes', 'Scrambler', 'Lightning reactions. Gets a piece of shots others would not, even when out of position.'],
  ['glove', 'Challenger', 'Big glove hand that snatches pucks. Shoot at his blocker side.'],
  ['blocker', 'The Wall', 'Square, steady and hard to beat clean. Rarely leaves the net open.'],
  ['positioning', 'The Wall', 'Square, steady and hard to beat clean. Moves well side to side, cuts angles, reads the shooter.'],
  ['rebound', 'Butterfly', 'Controls rebounds and steers pucks to the corners instead of the slot. Few second chances.'],
  ['puck_play', 'Rover', 'Plays the puck like a third defenseman and moves it up fast to start the breakout.'],
]

const UTILITY = {
  F: { id: 'utility_f', name: 'Depth Forward', desc: 'Balanced, without a standout skill. Fills a role on the bottom lines.' },
  D: { id: 'utility_d', name: 'Depth Defenseman', desc: 'Balanced, without a standout skill. A steady third-pair option.' },
}

export const ARCHETYPES = [...F.filter((a) => a.name), ...Object.values(SKILL), ...D, ...Object.values(UTILITY), ...G_STYLE.map(([, n, d]) => ({ id: n.toLowerCase().replace(/\W+/g, '_'), name: n, desc: d }))]
  .filter((a, i, arr) => arr.findIndex((b) => b.id === a.id) === i)

// players: [{ pid, pos, data, pct }] (pct = grade percentile within group). Returns Map pid -> archetype.
export function assignArchetypes(players) {
  const out = new Map()
  for (const g of ['F', 'D']) {
    const list = players.filter((p) => groupOf(p.pos) === g)
    if (!list.length) continue
    const keys = Object.keys(COMPOSITES)
    const raw = list.map((p) => keys.map((k) => COMPOSITES[k](p.data)))
    const mean = keys.map((_, j) => raw.reduce((a, r) => a + r[j], 0) / raw.length)
    const sd = keys.map((_, j) => Math.sqrt(raw.reduce((a, r) => a + (r[j] - mean[j]) ** 2, 0) / raw.length) || 1)
    const protos = g === 'F' ? F : D
    list.forEach((p, i) => {
      const z = Object.fromEntries(keys.map((k, j) => [k, (raw[i][j] - mean[j]) / sd[j]]))
      let best = null, bestScore = -Infinity
      for (const a of protos) {
        if (a.minPct && (p.pct ?? 0) < a.minPct) continue
        if (a.maxPct && (p.pct ?? 0) > a.maxPct) continue
        if (a.pos && !a.pos.includes(p.pos)) continue
        const norm = Math.sqrt(Object.values(a.w).reduce((s, v) => s + v * v, 0))
        const score = Object.entries(a.w).reduce((s, [k, v]) => s + v * z[k], 0) / norm
        if (score > bestScore) { bestScore = score; best = a }
      }
      if (best?.id === 'skill') {
        const m = (z.SHT + z.PAS + z.HND) / 3
        const pick = [['sniper', z.SHT - m + .15 * z.SLP], ['playmaker', z.PAS - m], ['dangler', z.HND - m + .35 * (z.SKT - m)]].sort((x, y) => y[1] - x[1])[0][0]
        best = SKILL[pick]
      }
      const arch = bestScore < 0.55 ? UTILITY[g] : best
      out.set(p.pid, { ...arch, traits: traitsFor(z, p, arch.id) })
    })
  }
  for (const p of players.filter((x) => x.pos === 'G')) {
    let top = null
    for (const [k, name, desc] of G_STYLE) {
      const v = parseFloat(p.data[k]) || 0
      if (!top || v > top.v) top = { v, id: name.toLowerCase().replace(/\W+/g, '_'), name, desc }
    }
    out.set(p.pid, { ...top, traits: goalieTraits(p) })
  }
  return out
}

// Up to two short flags for what stands out beyond the role (strong or weak).
const TRAITS = [
  ['STA', -1.1, 'Tires quickly'], ['STA', 1.2, 'Tireless'],
  ['DIS', -1.2, 'Penalty-prone'], ['DIS', 1.3, 'Disciplined'],
  ['SIZE', 1.3, 'Big body'], ['SIZE', -1.3, 'Undersized'],
  ['SKT', 1.4, 'Fast'], ['SKT', -1.4, 'Slow skater'],
  ['PHY', 1.4, 'Physical'], ['PHY', -1.4, 'Light on the body'],
  ['STK', 1.4, 'Long stick'], ['STK', -1.3, 'Weak defensively'],
  ['SLP', 1.5, 'Big slap shot'], ['HND', 1.5, 'Soft hands'], ['FO', 1.4, 'Wins faceoffs'],
]
const REDUNDANT = { sniper: [], playmaker: [], dangler: ['Soft hands'], speedster: ['Fast'], energy: ['Tireless', 'Fast'], heavy_shooter: ['Big slap shot'], bomber: ['Big slap shot'],
  enforcer: ['Physical', 'Penalty-prone'], enforcer_d: ['Physical', 'Penalty-prone'], grinder: ['Physical'], power_fwd: ['Physical'], net_front: ['Big body'],
  faceoff: ['Wins faceoffs'], shutdown_f: ['Long stick', 'Disciplined'], shutdown_d: ['Long stick', 'Disciplined'], workhorse_d: ['Tireless'], puck_mover: ['Fast'], stay_home: ['Physical'] }
function traitsFor(z, p, archId) {
  const skip = new Set(REDUNDANT[archId] || [])
  const hits = TRAITS.filter(([k, cut, label]) => !skip.has(label) && !(label === 'Wins faceoffs' && p.pos !== 'C') && (cut > 0 ? z[k] >= cut : z[k] <= cut))
    .map(([k, cut, label]) => [label, Math.abs(z[k]) - Math.abs(cut)]).sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0])
  const age = parseInt(p.data.age)
  if (hits.length < 2 && age <= 20) hits.push('Young')
  if (hits.length < 2 && age >= 34) hits.push('Veteran')
  return hits
}
function goalieTraits(p) {
  const d = p.data, n = (k) => parseFloat(d[k]) || 0, t = []
  const g = n('glove'), b = n('blocker')
  if (Math.abs(g - b) >= 10) t.push(g > b ? 'Weak blocker side' : 'Weak glove side')
  if (n('rebound') <= 55) t.push('Gives up rebounds')
  if (t.length < 2 && n('puck_play') >= 80) t.push('Handles the puck')
  const age = parseInt(d.age)
  if (t.length < 2 && age <= 21) t.push('Young')
  if (t.length < 2 && age >= 34) t.push('Veteran')
  return t.slice(0, 2)
}

// CPU club identities (assigned when the draft starts). Scheme fits get a small, capped bonus in auto-pick.
export const SCHEMES = {
  speed: { name: 'Run & Gun', desc: 'Speed and skill: speedsters, danglers, energy forwards, puck-moving and offensive defensemen.' },
  heavy: { name: 'Heavy', desc: 'Size and sandpaper: power forwards, grinders, net-front bodies, bruisers and point bombers.' },
  defense: { name: 'Defense First', desc: 'Keep it out of the net: shutdown and two-way forwards, faceoff aces, shutdown defensemen.' },
  firepower: { name: 'Firepower', desc: 'Score in bunches: snipers, playmakers, heavy shooters, point bombers and offensive defensemen.' },
  balanced: { name: 'Two-Way', desc: 'No weak spots: franchise and two-way players, energy forwards, puck movers.' },
}
