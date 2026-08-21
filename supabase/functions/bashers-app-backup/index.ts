import { gzipSync } from 'node:zlib'
import { createClient } from 'npm:@supabase/supabase-js@2.57.4'

// Standby copy of the production UI.
//
// The main `bashers-app` function is 1.7MB, almost all of it embedded images,
// so cloning its source is impractical. Its *output* is a self-contained page
// that pulls live data from Supabase at runtime, so a cached copy of that
// output is a faithful backup: same markup, same behaviour, live data.
//
// GET  -> serve the cached snapshot.
// POST -> refresh the snapshot from the main function (admin PIN required).
//
// Refresh deliberately keeps the previous snapshot when the fetch looks wrong,
// so a broken main app can never overwrite a good backup.

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-admin-pin',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

const SNAPSHOT_KEY = 'bashers_rendered_snapshot'
const CHUNK = 400_000
// A healthy render carries the app shell and is far larger than an error page.
const MIN_BYTES = 200_000
const SENTINELS = ['<section id="matches"', 'id="matchesList"', 'id="stand"']

const url = Deno.env.get('SUPABASE_URL')!
let secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
if (!secret) {
  try {
    secret = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || ''
  } catch {
    // The database client surfaces missing configuration below.
  }
}
const db = createClient(url, secret, { auth: { persistSession: false } })

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function isAdmin(pin: string | null) {
  if (!pin) return false
  const { data } = await db
    .from('admin_codes')
    .select('role')
    .eq('pin_hash', await sha256(String(pin).trim().toUpperCase()))
    .eq('active', true)
    .maybeSingle()
  return data?.role === 'admin'
}

// btoa on a megabyte-long argument overflows the call stack, so build it up.
function toBase64(bytes: Uint8Array) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(binary)
}

function fromBase64(value: string) {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function readSnapshot() {
  const { data, error } = await db
    .from('frontend_artifacts_runtime')
    .select('payload,part_no')
    .eq('artifact_key', SNAPSHOT_KEY)
    .order('part_no', { ascending: true })
  if (error) throw error
  if (!data?.length) return null
  return data.map((row) => row.payload).join('')
}

async function refresh() {
  // Deno's fetch transparently decodes the main function's gzip response.
  const response = await fetch(`${url}/functions/v1/bashers-app`, {
    headers: { apikey: secret, Authorization: `Bearer ${secret}` },
  })
  if (!response.ok) throw new Error(`main app returned ${response.status}`)

  const html = await response.text()
  if (html.length < MIN_BYTES) {
    throw new Error(`main app returned only ${html.length} bytes; keeping previous snapshot`)
  }
  const missing = SENTINELS.filter((mark) => !html.includes(mark))
  if (missing.length) {
    throw new Error(`main app output missing ${missing.join(', ')}; keeping previous snapshot`)
  }

  const encoded = toBase64(gzipSync(new TextEncoder().encode(html)))
  const rows = []
  for (let i = 0; i < encoded.length; i += CHUNK) {
    rows.push({ artifact_key: SNAPSHOT_KEY, part_no: rows.length, payload: encoded.slice(i, i + CHUNK) })
  }

  const { error: clearError } = await db.from('frontend_artifacts_runtime').delete().eq('artifact_key', SNAPSHOT_KEY)
  if (clearError) throw clearError
  const { error: writeError } = await db.from('frontend_artifacts_runtime').insert(rows)
  if (writeError) throw writeError

  const stored = await readSnapshot()
  if (stored !== encoded) throw new Error('snapshot write did not read back identically')

  return { bytes: html.length, parts: rows.length, encoded: encoded.length }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  try {
    if (req.method === 'POST') {
      if (!(await isAdmin(req.headers.get('x-admin-pin') || (await req.json().catch(() => ({}))).pin || ''))) {
        return new Response(JSON.stringify({ error: 'Admin permission required' }), {
          status: 403,
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      }
      const result = await refresh()
      return new Response(JSON.stringify({ ok: true, ...result }), {
        headers: { ...cors, 'Content-Type': 'application/json' },
      })
    }

    const encoded = await readSnapshot()
    if (!encoded) {
      return new Response('No backup snapshot stored yet. POST here with an admin PIN to create one.', {
        status: 503,
        headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }

    return new Response(fromBase64(encoded), {
      headers: {
        ...cors,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Encoding': 'gzip',
        'Cache-Control': 'no-store, max-age=0',
        'X-Bashers-App': 'backup-snapshot',
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return new Response(`Backup app failed: ${message}`, {
      status: 500,
      headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
})
