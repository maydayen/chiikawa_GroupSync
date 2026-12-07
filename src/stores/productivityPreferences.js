import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { isDemoMode, supabase } from '../services/supabase.js'
import {
  DEFAULT_PRODUCTIVITY_PREFS,
  getWorkingStyleMeta,
  normalizeProductivityPrefs,
  productivityPrefsFromDb,
  productivityPrefsToDb,
  resolvePreferredBufferHours
} from '../utils/taskPlanning.js'

export const PRODUCTIVITY_PREF_PREFIX = 'synkita-productivity-prefs:'

function storageKeyFor(userId) {
  return `${PRODUCTIVITY_PREF_PREFIX}${userId || 'demo'}`
}

function isMissingTableError(error) {
  if (!error) return false
  const code = String(error.code || '')
  const msg = String(error.message || '').toLowerCase()
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === '42501' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('permission denied')
  )
}

export function readUserProductivityCache(userId, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage || !userId) return null
  try {
    const raw = storage.getItem(storageKeyFor(userId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? normalizeProductivityPrefs(parsed) : null
  } catch {
    return null
  }
}

export function writeUserProductivityCache(userId, prefs, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage || !userId) return
  try {
    storage.setItem(storageKeyFor(userId), JSON.stringify(normalizeProductivityPrefs(prefs)))
  } catch {
    // Storage may be unavailable in restricted sandboxes
  }
}

export const useProductivityPreferencesStore = defineStore('productivityPreferences', () => {
  const userId = ref('')
  const prefs = ref({ ...DEFAULT_PRODUCTIVITY_PREFS, skills: [] })
  const loading = ref(false)
  const saving = ref(false)
  const loadedFor = ref('')
  const remoteAvailable = ref(!isDemoMode)
  const lastSyncSource = ref('default') // 'default' | 'local' | 'supabase'
  const lastError = ref('')
  const teamPrefsByUserId = ref({})

  const workingStyleMeta = computed(() => getWorkingStyleMeta(prefs.value.workingStyle))
  const bufferHours = computed(() => resolvePreferredBufferHours(prefs.value))

  function resetForSession() {
    userId.value = ''
    prefs.value = { ...DEFAULT_PRODUCTIVITY_PREFS, skills: [] }
    loading.value = false
    saving.value = false
    loadedFor.value = ''
    lastSyncSource.value = 'default'
    lastError.value = ''
    teamPrefsByUserId.value = {}
  }

  async function loadForUser(uid, { force = false, client = supabase, demo = isDemoMode, storage } = {}) {
    const targetUid = demo ? 'demo' : String(uid || '').trim()
    if (!targetUid) {
      resetForSession()
      return prefs.value
    }

    if (!force && loadedFor.value === targetUid && !loading.value) {
      return prefs.value
    }

    userId.value = targetUid
    lastError.value = ''

    // Hydrate per-user cached preferences immediately (never from another user's key).
    const cached = readUserProductivityCache(targetUid, storage)
    if (cached) {
      prefs.value = cached
      lastSyncSource.value = 'local'
    } else {
      prefs.value = { ...DEFAULT_PRODUCTIVITY_PREFS, skills: [] }
      lastSyncSource.value = 'default'
    }

    if (demo || !client) {
      loadedFor.value = targetUid
      remoteAvailable.value = false
      return prefs.value
    }

    loading.value = true
    try {
      const { data, error } = await client
        .from('user_productivity_preferences')
        .select('*')
        .eq('user_id', targetUid)
        .maybeSingle()

      if (error) {
        if (isMissingTableError(error)) {
          remoteAvailable.value = false
        } else {
          lastError.value = error.message || 'Could not load productivity preferences.'
        }
        loadedFor.value = targetUid
        return prefs.value
      }

      remoteAvailable.value = true
      if (data) {
        const normalized = productivityPrefsFromDb(data)
        prefs.value = normalized
        writeUserProductivityCache(targetUid, normalized, storage)
        lastSyncSource.value = 'supabase'
      } else {
        // No saved row in Supabase yet: keep Balanced default (or local cache if previously edited offline)
        if (!cached) {
          prefs.value = { ...DEFAULT_PRODUCTIVITY_PREFS, skills: [] }
          lastSyncSource.value = 'default'
        }
      }
      loadedFor.value = targetUid
      return prefs.value
    } finally {
      loading.value = false
    }
  }

  async function saveForUser(uid, patch, { client = supabase, demo = isDemoMode, storage } = {}) {
    const targetUid = demo ? 'demo' : String(uid || userId.value || '').trim()
    if (!targetUid) {
      lastError.value = 'Sign in to save personal productivity preferences.'
      return { ok: false, persistedToSupabase: false, error: lastError.value }
    }

    const next = normalizeProductivityPrefs({ ...prefs.value, ...patch })
    userId.value = targetUid
    prefs.value = next
    writeUserProductivityCache(targetUid, next, storage)
    lastError.value = ''

    if (demo || !client) {
      loadedFor.value = targetUid
      lastSyncSource.value = 'local'
      return { ok: true, persistedToSupabase: false, prefs: next }
    }

    saving.value = true
    try {
      const payload = productivityPrefsToDb(targetUid, next)
      const { data, error } = await client
        .from('user_productivity_preferences')
        .upsert(payload, { onConflict: 'user_id' })
        .select('*')
        .single()

      if (error) {
        if (isMissingTableError(error)) {
          remoteAvailable.value = false
          lastSyncSource.value = 'local'
          return { ok: true, persistedToSupabase: false, migrationPending: true, prefs: next }
        }
        lastError.value = error.message || 'Could not save productivity preferences.'
        return { ok: false, persistedToSupabase: false, error: lastError.value, prefs: next }
      }

      remoteAvailable.value = true
      const synced = data ? productivityPrefsFromDb(data) : next
      prefs.value = synced
      writeUserProductivityCache(targetUid, synced, storage)
      loadedFor.value = targetUid
      lastSyncSource.value = 'supabase'
      return { ok: true, persistedToSupabase: true, prefs: synced }
    } finally {
      saving.value = false
    }
  }

  // Dedupes concurrent team-preference fetches (analysis page and document
  // analysis both request the same roster within milliseconds) and avoids
  // re-fetching an unchanged roster on every run.
  let teamPrefsCache = { key: '', rows: null, at: 0 }
  const TEAM_PREFS_CACHE_TTL_MS = 30_000
  let teamPrefsInFlight = null

  async function loadTeamPreferences(memberUserIds = [], { client = supabase, demo = isDemoMode } = {}) {
    const ids = [...new Set((Array.isArray(memberUserIds) ? memberUserIds : []).map((id) => String(id || '').trim()).filter(Boolean))]
    const result = {}
    for (const id of ids) {
      result[id] = id === userId.value
        ? { ...prefs.value }
        : { ...DEFAULT_PRODUCTIVITY_PREFS, skills: [] }
    }
    if (!ids.length || demo || !client || !remoteAvailable.value) {
      teamPrefsByUserId.value = { ...teamPrefsByUserId.value, ...result }
      return result
    }
    const cacheKey = [...ids].sort().join(',')
    const cached = teamPrefsCache.key === cacheKey && teamPrefsCache.rows && Date.now() - teamPrefsCache.at < TEAM_PREFS_CACHE_TTL_MS
    let rows = null
    if (cached) {
      rows = teamPrefsCache.rows
    } else {
      if (!teamPrefsInFlight) {
        teamPrefsInFlight = client
          .from('user_productivity_preferences')
          .select('*')
          .in('user_id', ids)
          .then(({ data, error }) => {
            teamPrefsInFlight = null
            if (isMissingTableError(error)) {
              remoteAvailable.value = false
              return null
            }
            if (!error && Array.isArray(data)) {
              teamPrefsCache = { key: cacheKey, rows: data, at: Date.now() }
              return data
            }
            return null
          })
          .catch(() => {
            teamPrefsInFlight = null
            return null
          })
      }
      rows = await teamPrefsInFlight
    }
    if (rows) {
      for (const row of rows) {
        if (row?.user_id) result[row.user_id] = productivityPrefsFromDb(row)
      }
    }
    teamPrefsByUserId.value = { ...teamPrefsByUserId.value, ...result }
    return result
  }

  return {
    userId,
    prefs,
    loading,
    saving,
    loadedFor,
    remoteAvailable,
    lastSyncSource,
    lastError,
    teamPrefsByUserId,
    workingStyleMeta,
    bufferHours,
    resetForSession,
    loadForUser,
    saveForUser,
    loadTeamPreferences
  }
})
