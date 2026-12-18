import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabase = createClient(url, key, {
  auth: { persistSession: false },
  realtime: { params: { eventsPerSecond: 20 } },
})

export const BUCKET = 'draft-assets'
export const publicUrl = (path) => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl

const ERRORS = {
  BAD_TOKEN: 'Your seat in this room is no longer valid.',
  NOT_ADMIN: 'Only the commissioner can do that.',
  TEAM_TAKEN: 'That team was just taken. Pick another.',
  NO_DRAFT: 'No draft room found with that code.',
  NOT_YOUR_PICK: "It isn't your pick.",
  ALREADY_TAKEN: 'That player is already off the board.',
  SLOT_FILLED: 'That pick was just made.',
  NOT_LIVE: 'The draft is not running.',
  NAME_REQUIRED: 'Enter a name.',
  ROOM_FULL: 'This room is full.',
  SLOW_DOWN: 'Easy on the chat — slow down a little.',
  ALREADY_HAVE_TEAM: 'You already run a team. Ask the commissioner to change it.',
  ALREADY_STARTED: 'The draft has already started.',
  PICK_USED: 'That pick has already been made.',
  NEED_TEAMS: 'You need at least two teams.',
}

export async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) {
    const code = Object.keys(ERRORS).find((k) => error.message?.includes(k))
    const e = new Error(code ? ERRORS[code] : error.message)
    e.code = code
    throw e
  }
  return data
}

// per-room seat stored in this browser
const seatKey = (code) => `bbdraft:seat:${code.toUpperCase()}`
export const getSeat = (code) => { try { return JSON.parse(localStorage.getItem(seatKey(code))) } catch { return null } }
export const setSeat = (code, seat) => { try { localStorage.setItem(seatKey(code), JSON.stringify(seat)) } catch {} }
export const clearSeat = (code) => { try { localStorage.removeItem(seatKey(code)) } catch {} }
