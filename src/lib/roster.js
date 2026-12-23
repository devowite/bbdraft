import JSZip from 'jszip'
import Papa from 'papaparse'

// Names match the in-game player card; help text paraphrases the game guide.
export const SKATER_ATTRS = [
  ['speed', 'Speed', 'SPD', 'How fast he goes at full stride.'],
  ['agility', 'Agility', 'AGI', 'First strides, tight turns and edges in hard cuts. Also quicker dekes, and staying with a player who is deking him.'],
  ['stamina', 'Stamina', 'STA', 'How quickly he tires. Burst uses the same energy. Tired players are slower, turn worse, hit softer and take more penalties.'],
  ['passing', 'Passing', 'PAS', 'Harder passes that land on the tape. Low passing drifts off target, more so on long passes.'],
  ['slap_shot', 'Slap', 'SLP', 'How hard the slap shot is at full wind-up.'],
  ['wrist_shot', 'Wrist', 'WRS', 'How hard the wrist shot is.'],
  ['accuracy', 'Accuracy', 'ACC', 'How close the puck goes to where he aimed.'],
  ['body_check', 'Check', 'CHK', 'How hard he hits and how soon he can throw another. Also weight behind his punches.'],
  ['stick_check', 'Stick Check', 'STK', 'Poke-check reach and how fast he can poke again. Also makes him harder to deke.'],
  ['discipline', 'Discipline', 'DIS', 'How often the ref catches a slash, hook or trip on a poke. Low discipline also drops the gloves sooner.'],
  ['hands', 'Hands', 'HND', 'Stickhandling: wider, faster dekes, picks up loose pucks from further away, handles hard passes and gets a stick on tip-ins.'],
  ['faceoff', 'Faceoff', 'FO', 'Against the other center, the better he is the more time he has to win the draw.'],
  ['toughness', 'Toughness', 'TGH', 'How well he takes a hit: back in the play faster, keeps his helmet, gets hurt less, more health in a fight.'],
]
export const GOALIE_ATTRS = [
  ['reflexes', 'Reflex', 'REF', 'How fast he reacts to a shot, and how often he gets a piece of one.'],
  ['glove', 'Glove', 'GLV', 'Reach of the glove hand. Shooters aim at the weaker hand.'],
  ['blocker', 'Blocker', 'BLK', 'Reach of the blocker hand. Shooters aim at the weaker hand.'],
  ['positioning', 'Position', 'POS', 'How quickly he moves side to side, how far he comes out to cut the angle, and how well he reads a wind-up or deke.'],
  ['rebound', 'Rebound', 'REB', 'Good control sends the puck to the corner; bad control sends it to the slot.'],
  ['puck_play', 'Puckplay', 'PCK', 'How fast and how hard he moves the puck up to the defensemen.'],
]

export const groupOf = (pos) => (pos === 'G' ? 'G' : pos === 'LD' || pos === 'RD' ? 'D' : 'F')

// The game's OVR: the plain average of every rating on the card, nothing weighted.
export function computeOvr(row) {
  const keys = (row.pos || '').toUpperCase() === 'G' ? GOALIE_ATTRS : SKATER_ATTRS
  const vals = keys.map(([k]) => parseFloat(row[k])).filter((v) => !isNaN(v))
  return vals.length ? Math.round(vals.reduce((a, v) => a + v, 0) / vals.length) : 50
}

// $M per season. Uses the file's salary when present, else an estimate from OVR and age.
export function contractInfo(data, ovr) {
  const sal = parseFloat(data.salary)
  if (!isNaN(sal) && sal > 0) {
    return { value: sal, years: parseInt(data.years) || null, estimated: false, ntc: /^(true|yes|1)$/i.test(data.ntc || '') }
  }
  const age = parseInt(data.age) || 26
  const t = Math.max(0, Math.min(1, (ovr - 55) / 40))
  let v = 0.75 + Math.pow(t, 2.1) * 11.5
  if (age <= 21) v *= 0.55
  else if (age <= 24) v *= 0.8
  else if (age >= 34) v *= 0.75
  v = Math.max(0.75, Math.min(13.5, v))
  return { value: Math.round(v * 20) / 20, years: null, estimated: true, ntc: false }
}

// Letter grades relative to the pool, by position group (matches the server's percent_rank)
const GRADE_CUTS = [[97, 'A+'], [92, 'A'], [86, 'A-'], [78, 'B+'], [68, 'B'], [58, 'B-'], [46, 'C+'], [34, 'C'], [24, 'C-'], [15, 'D+'], [8, 'D'], [3, 'D-']]
export function gradeFromPct(p) {
  for (const [cut, g] of GRADE_CUTS) if (p >= cut) return g
  return 'F'
}
export function poolPercentiles(players) {
  const by = { F: [], D: [], G: [] }
  for (const p of players) by[groupOf(p.pos)].push(p.ovr)
  for (const k in by) by[k].sort((a, b) => a - b)
  const lower = (arr, v) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m } return lo }
  const out = new Map()
  for (const p of players) {
    const arr = by[groupOf(p.pos)]
    out.set(p.pid, arr.length > 1 ? (lower(arr, p.ovr) / (arr.length - 1)) * 100 : 50)
  }
  return out
}

export const fmtMoney = (v) => (v == null ? '—' : `$${v.toFixed(v < 10 ? 2 : 1)}M`)

function findPrefix(zip) {
  const names = Object.keys(zip.files)
  const hit = names.find((n) => /(^|\/)players\.csv$/i.test(n) && !/__MACOSX/.test(n) && !/snapshot\//i.test(n))
  if (!hit) return null
  return hit.slice(0, hit.length - 'players.csv'.length)
}

const parseCsv = (text) =>
  Papa.parse(text.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: 'greedy' })

async function shrinkLogo(blob) {
  try {
    const bmp = await createImageBitmap(blob)
    const max = 256
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s)
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
    return await new Promise((r) => c.toBlob(r, 'image/png'))
  } catch {
    return null
  }
}

export async function parseRosterZip(file) {
  const zip = await JSZip.loadAsync(file)
  const prefix = findPrefix(zip)
  if (prefix == null) throw new Error('No players.csv found in that zip. Export a roster file from the game and zip the folder.')
  const read = async (n) => { const f = zip.file(prefix + n); return f ? f.async('string') : null }
  const teamsTxt = await read('teams.csv')
  const playersTxt = await read('players.csv')
  const cfg = (await read('roster.cfg')) || ''
  if (!teamsTxt) throw new Error('No teams.csv found next to players.csv.')
  const teamsCsv = parseCsv(teamsTxt)
  const playersCsv = parseCsv(playersTxt)
  const rosterName = (cfg.match(/name\s*=\s*"([^"]*)"/) || [])[1] || file.name.replace(/\.zip$/i, '')

  const teams = teamsCsv.data.filter((t) => t.abbr).map((t) => ({
    abbr: t.abbr.trim().toUpperCase(),
    city: (t.city || '').trim(), nick: (t.nick || '').trim(),
    conference: (t.conference || '').trim(), division: (t.division || '').trim(),
    primary: t.primary || '#3f3f46', secondary: t.secondary || '#a1a1aa', tertiary: t.tertiary || '#ffffff',
    logoFile: (t.logo || '').trim(),
  }))

  // Logos: shrink to 256px PNGs keyed by team abbr
  const logoBlobs = {}
  for (const t of teams) {
    if (!t.logoFile) continue
    const lf = zip.file(prefix + 'logos/' + t.logoFile) || zip.file(prefix + t.logoFile)
    if (!lf) continue
    const raw = await lf.async('blob')
    const small = await shrinkLogo(new Blob([raw]))
    if (small) logoBlobs[t.abbr] = small
  }

  const players = []
  playersCsv.data.forEach((r, i) => {
    if (!r.abbr && !r.last && !r.first) return
    const pos = (r.pos || '').trim().toUpperCase()
    if (!pos) return
    const data = { ...r }
    const ovr = computeOvr(r)
    players.push({
      pid: i + 1,
      first: (r.first || '').trim(), last: (r.last || '').trim() || 'Unnamed',
      pos, age: parseInt(r.age) || null, ovr,
      orig_abbr: (r.abbr || '').trim().toUpperCase(),
      data,
    })
  })

  return {
    zip, prefix, rosterName, teams, players, logoBlobs,
    playerHeader: playersCsv.meta.fields,
  }
}

// ---------- export back to a game roster file ----------
function assignRoster(rows) {
  // rows: [{...data}] for one club, with numeric ovr on ._ovr
  const pro = rows.filter((r) => !(parseInt(r.age) < 18))
  const forcedFarm = rows.filter((r) => parseInt(r.age) < 18)
  const take = (list, pred) => {
    let best = -1
    for (let i = 0; i < list.length; i++) if (pred(list[i]) && (best < 0 || list[i]._ovr > list[best]._ovr)) best = i
    return best < 0 ? null : list.splice(best, 1)[0]
  }
  const pool = [...pro]
  const out = []
  // Each line/pair slot is a unit + position, and the game allows one player per slot.
  // A slot takes a natural fit first; otherwise the best player from the same group moves over and is listed there.
  const fill = (unit, slotPos, group) => {
    const r = take(pool, (x) => x.pos === slotPos) || take(pool, (x) => groupOf(x.pos) === group)
    if (r) out.push([{ ...r, pos: slotPos }, unit])
  }
  fill('G1', 'G', 'G'); fill('G2', 'G', 'G')
  for (const u of ['D1', 'D2', 'D3']) { fill(u, 'LD', 'D'); fill(u, 'RD', 'D') }
  for (const u of ['L1', 'L2', 'L3', 'L4']) { fill(u, 'LW', 'F'); fill(u, 'C', 'F'); fill(u, 'RW', 'F') }
  for (let i = 0; i < 3; i++) { const r = take(pool, () => true); if (r) out.push([r, 'RESERVE']) }
  const farm = [...pool, ...forcedFarm].sort((a, b) => b._ovr - a._ovr)
  const dropped = farm.splice(27)
  return {
    lines: out.map(([r, unit]) => ({ ...r, level: 'PRO', unit })),
    farm: farm.map((r) => ({ ...r, level: 'FARM', unit: '' })),
    dropped,
  }
}

export function buildExportRows({ picks, players, teams, undrafted = 'drop' }) {
  const byPid = new Map(players.map((p) => [p.pid, p]))
  const clubs = new Map(teams.map((t) => [t.abbr, []]))
  const drafted = new Set()
  for (const pk of picks) {
    if (pk.player_pid == null) continue
    const p = byPid.get(pk.player_pid); if (!p) continue
    drafted.add(p.pid)
    clubs.get(pk.team_abbr)?.push({ ...p.data, abbr: pk.team_abbr, _ovr: p.ovr, pos: p.pos })
  }
  if (undrafted === 'original') {
    for (const p of players) {
      if (drafted.has(p.pid)) continue
      if (!clubs.has(p.orig_abbr)) clubs.set(p.orig_abbr, [])
      clubs.get(p.orig_abbr).push({ ...p.data, abbr: p.orig_abbr, _ovr: p.ovr, pos: p.pos })
    }
  }
  const rows = []; const warnings = []
  for (const [abbr, list] of clubs) {
    if (!list.length) continue
    const { lines, farm, dropped } = assignRoster(list)
    if (dropped.length) warnings.push(`${abbr}: ${dropped.length} player(s) over the 50-contract limit were left out.`)
    const used = new Set()
    for (const r of [...lines, ...farm]) {
      let n = parseInt(r.num)
      if (!(n >= 1 && n <= 99) || used.has(n)) {
        n = 1; while (used.has(n) && n < 99) n++
      }
      used.add(n)
      const { _ovr, ...clean } = r
      rows.push({ ...clean, num: String(n), letter: '' })
    }
  }
  return { rows, warnings }
}

// Is the stored original available? (Large roster mods are not stored.)
export async function originalAvailable(zipUrl) {
  try { const r = await fetch(zipUrl, { method: 'HEAD' }); return r.ok } catch { return false }
}

// Check a locally chosen file is the same roster the draft was built from.
async function verifyOriginal(zip, prefix, players) {
  const f = zip.file(prefix + 'players.csv')
  if (!f) throw new Error("That zip has no players.csv. Choose the roster file this draft was created from.")
  const rows = parseCsv(await f.async('string')).data
  const sample = players.slice(0, 60)
  const bad = sample.filter((p) => ((rows[p.pid - 1]?.last || '').trim() || 'Unnamed') !== p.last).length
  if (bad > sample.length * 0.1) throw new Error("That isn't the roster file this draft was created from. Choose the same zip that was uploaded at setup.")
}

export async function buildRosterZip({ zipUrl, zipFile, draftName, picks, players, teams, undrafted }) {
  let src = zipFile
  if (!src) {
    const res = await fetch(zipUrl).catch(() => null)
    if (!res || !res.ok) { const e = new Error('Choose the original roster file to build the export.'); e.code = 'NEED_ORIGINAL'; throw e }
    src = await res.blob()
  }
  const zip = await JSZip.loadAsync(src)
  const prefix = findPrefix(zip)
  if (prefix == null) throw new Error('No players.csv found in that zip.')
  if (zipFile) await verifyOriginal(zip, prefix, players)
  const headerTxt = await zip.file(prefix + 'players.csv').async('string')
  const fields = parseCsv(headerTxt).meta.fields
  const { rows, warnings } = buildExportRows({ picks, players, teams, undrafted })
  const csv = Papa.unparse({ fields, data: rows.map((r) => fields.map((f) => r[f] ?? '')) })
  zip.file(prefix + 'players.csv', csv + '\n')
  const cfgFile = zip.file(prefix + 'roster.cfg')
  const newName = `${draftName}`.replace(/"/g, '').slice(0, 60)
  if (cfgFile) {
    const cfg = await cfgFile.async('string')
    zip.file(prefix + 'roster.cfg', /name\s*=/.test(cfg) ? cfg.replace(/name\s*=\s*"[^"]*"/, `name="${newName}"`) : cfg + `\nname="${newName}"\n`)
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
  return { blob, warnings, count: rows.length }
}

export function resultsCsv({ picks, players, teams, participants }) {
  const byPid = new Map(players.map((p) => [p.pid, p]))
  const tm = new Map(teams.map((t) => [t.abbr, t]))
  const gm = new Map(participants.map((p) => [p.id, p.name]))
  const data = picks.filter((p) => p.player_pid != null).map((pk) => {
    const p = byPid.get(pk.player_pid); const t = tm.get(pk.team_abbr)
    return {
      overall: pk.overall, round: pk.round, pick: pk.pick_in_round, team: pk.team_abbr,
      team_name: t ? `${t.city} ${t.nick}` : '', gm: t?.participant_id ? gm.get(t.participant_id) || '' : 'CPU',
      player: `${p.first} ${p.last}`, pos: p.pos, age: p.age, grade: p.grade || '',
      auto: pk.auto ? 'yes' : '',
    }
  })
  return Papa.unparse(data)
}

export function download(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
