import { createClient } from '@supabase/supabase-js'

// Works in Vite (import.meta.env) and in plain Node (tests): Node supplies
// env vars directly, and import.meta.env exists but is empty there.
const HAS_PROCESS = typeof process !== 'undefined' && typeof process.env !== 'undefined'
function env(key) {
  try {
    return import.meta.env?.[key] ?? (HAS_PROCESS ? process.env[key] : '') ?? ''
  } catch {
    return ''
  }
}

const url = env('VITE_SUPABASE_URL')
const anonKey =
  env('VITE_SUPABASE_ANON_KEY') ||
  env('VITE_SUPABASE_PUBLISHABLE_KEY') ||
  env('VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY')

// Without both values the app runs in demo mode: in-memory data, no sync.
export const isDemoMode = !url || !anonKey

export const supabase = isDemoMode
  ? null
  : createClient(url, anonKey, {
      auth: {
        persistSession: true,
        detectSessionInUrl: true,
        flowType: 'pkce'
      }
    })

// PostgREST rejects payloads containing columns missing from the live table
// with PGRST204 ("Could not find the '...' column of ... in the schema cache").
// This happens when a migration (e.g. end_date/starts_at/ends_at on
// availability/calendar_events) hasn't been applied to the database yet.
// writeWithColumnFallback runs the write, and if PostgREST names an unknown
// column, strips that key and retries — so saves succeed on older schemas
// instead of surfacing a schema-cache error.
export function isUnknownColumnError(err) {
  if (!err) return false
  const message = String(err.message || err.details || err.hint || '')
  return /PGRST204/i.test(message) || /could not find the '.*' column/i.test(message)
}

function unknownColumnName(err) {
  const message = String(err?.message || err?.details || '')
  const match = /could not find the '([^']+)' column/i.exec(message) || /'([^']+)' .* column/i.exec(message)
  return match ? match[1] : null
}

// Cache missing columns discovered per table key so subsequent writes succeed
// on the very first round-trip instead of paying repeated PGRST204 retry RTTs.
const _knownMissingColumnsByTable = new Map()

function stripColumns(payload, columns) {
  if (!columns || !columns.size) return payload
  const stripObj = (obj) => {
    if (!obj || typeof obj !== 'object') return obj
    let changed = false
    const copy = {}
    for (const [k, v] of Object.entries(obj)) {
      if (columns.has(k)) changed = true
      else copy[k] = v
    }
    return changed ? copy : obj
  }
  return Array.isArray(payload) ? payload.map(stripObj) : stripObj(payload)
}

export async function writeWithColumnFallback(runWrite, payload, maxRetries = 6, cacheKey = '') {
  const cachedSet = cacheKey ? _knownMissingColumnsByTable.get(cacheKey) : null
  let current = cachedSet ? stripColumns(payload, cachedSet) : payload
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const result = await runWrite(current)
    if (!result.error || !isUnknownColumnError(result.error)) return result
    const column = unknownColumnName(result.error)
    const isMissing = Array.isArray(current)
      ? current.some(row => row && column in row)
      : column in (current || {})
    if (!column || !isMissing) {
      // Column name couldn't be parsed or isn't in the payload — nothing left to strip
      return result
    }
    if (cacheKey) {
      let set = _knownMissingColumnsByTable.get(cacheKey)
      if (!set) {
        set = new Set()
        _knownMissingColumnsByTable.set(cacheKey, set)
      }
      set.add(column)
    }
    if (Array.isArray(current)) {
      current = current.map(row => {
        if (!row || !(column in row)) return row
        const { [column]: _removed, ...rest } = row
        return rest
      })
    } else {
      const { [column]: _removed, ...rest } = current
      current = rest
    }
  }
  return { error: { message: 'Too many unknown columns rejected while saving.' } }
}
