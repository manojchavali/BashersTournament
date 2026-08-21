import { createClient } from 'npm:@supabase/supabase-js@2.57.4'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-admin-pin',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: cors })

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

const url = Deno.env.get('SUPABASE_URL')!
let secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
if (!secret) {
  try {
    secret = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || ''
  } catch {
    // The missing key is surfaced by the database client below.
  }
}

const db = createClient(url, secret, { auth: { persistSession: false } })

async function user(pin: string | null) {
  const normalized = String(pin || '').trim().toUpperCase()
  if (normalized.length < 4) return null
  const hash = await sha256(normalized)
  const { data } = await db
    .from('admin_codes')
    .select('id,display_name,role,captain_team_id')
    .eq('pin_hash', hash)
    .eq('active', true)
    .maybeSingle()
  return data || null
}

// Mirrors public.set_is_complete() in the database. A capped set ends the
// moment either side reaches the cap, which is what makes 17-16 a win: without
// that branch a 16-16 set can never finish, because every further point leaves
// the lead below two while scorePoint below already refuses to add more.
function setRequirement(match: {
  current_set: number
  points_a: number
  points_b: number
  best_of?: number
  points_to_win?: number
  deciding_points?: number
  win_by_two?: boolean
  points_cap?: number | null
}) {
  const bestOf = Number(match.best_of) || 3
  const target = Number(match.current_set) >= bestOf
    ? Number(match.deciding_points) || 15
    : Number(match.points_to_win) || 25
  const cap = Number(match.points_cap) > 0 ? Number(match.points_cap) : null
  const winByTwo = match.win_by_two !== false
  const leading = Math.max(Number(match.points_a) || 0, Number(match.points_b) || 0)
  const trailing = Math.min(Number(match.points_a) || 0, Number(match.points_b) || 0)
  const complete = cap !== null && leading >= cap
    ? true
    : leading >= target && (!winByTwo || leading - trailing >= 2)
  return { target, cap, winByTwo, complete }
}

function requirementText(requirement: { target: number; cap: number | null; winByTwo: boolean }) {
  const lead = requirement.winByTwo ? ' and a 2-point lead' : ''
  const cap = requirement.cap ? `, or ${requirement.cap} to win on the cap` : ''
  return `at least ${requirement.target} points${lead}${cap}`
}

async function audit(matchId: string, action: string, activeUser: any, details: Record<string, unknown>) {
  const { error } = await db.from('match_audit_log').insert({ match_id: matchId, action, details, actor_id: activeUser.id, actor_name: activeUser.display_name })
  if (error) throw error
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const body = await req.json().catch(() => ({}))
    const activeUser = await user(req.headers.get('x-admin-pin') || body.pin || '')
    if (!activeUser) return json({ error: 'Invalid PIN' }, 401)
    if (!['admin', 'scorer', 'captain'].includes(activeUser.role)) {
      return json({ error: 'Scoring role required' }, 403)
    }

    const { data: match, error: matchError } = await db
      .from('matches')
      .select('*')
      .eq('id', body.matchId)
      .single()
    if (matchError) throw matchError
    if (match.status !== 'live') return json({ error: 'Only LIVE matches can be scored' }, 403)
    if (
      ['scorer', 'captain'].includes(activeUser.role) &&
      match.assigned_scorer_id !== activeUser.id
    ) {
      return json({ error: 'This match is assigned to another scorer.' }, 403)
    }
    if (activeUser.role === 'scorer' && !match.assigned_scorer_id) {
      await db
        .from('matches')
        .update({
          assigned_scorer_id: activeUser.id,
          assigned_scorer_name: activeUser.display_name,
          updated_at: new Date().toISOString(),
        })
        .eq('id', match.id)
    }

    const action = body.action
    const requirement = setRequirement(match)

    if (action === 'scorePoint') {
      if (requirement.complete) {
        return json({ error: 'This set has reached a valid final score. Finish the set before adding another point.' }, 400)
      }
      const { data, error } = await db.rpc('record_volleyball_point', {
        p_match_id: match.id,
        p_side: body.side,
        p_event_type: String(body.eventType || 'quick'),
        p_player_id: body.playerId || null,
        p_actor_id: activeUser.id,
        p_actor_name: activeUser.display_name,
        p_client_event_id: body.clientEventId || null,
      })
      if (error) throw error
      await audit(match.id, 'score_correction', activeUser, { kind: 'remove_team_point', side: body.side, before: `${match.points_a}-${match.points_b}` })
      return json({ ok: true, match: data })
    }

    if (action === 'removeTeamPoint') {
      const { data, error } = await db.rpc('undo_last_volleyball_point_for_side', {
        p_match_id: match.id,
        p_side: body.side,
        p_actor_id: activeUser.id,
        p_actor_name: activeUser.display_name,
      })
      if (error) throw error
      await audit(match.id, 'score_undo', activeUser, { before: `${match.points_a}-${match.points_b}` })
      return json({ ok: true, match: data })
    }

    if (action === 'undoPoint') {
      const { data, error } = await db.rpc('undo_last_volleyball_point', {
        p_match_id: match.id,
        p_actor_id: activeUser.id,
        p_actor_name: activeUser.display_name,
      })
      if (error) throw error
      return json({ ok: true, match: data })
    }

    if (action === 'finishSet') {
      if (!requirement.complete) {
        return json(
          {
            error: `Set ${match.current_set} needs ${requirementText(requirement)}. Current score: ${match.points_a}-${match.points_b}.`,
          },
          400,
        )
      }
      const { data, error } = await db.rpc('finish_match_set', { p_match_id: match.id })
      if (error) throw error
      await audit(match.id, 'set_finished', activeUser, { set: match.current_set, score: `${match.points_a}-${match.points_b}` })
      return json({ ok: true, match: data })
    }

    return json({ error: 'Unknown action' }, 400)
  } catch (error) {
    console.error(error)
    const message = error instanceof Error ? error.message : 'Server error'
    return json({ error: message }, 500)
  }
})
