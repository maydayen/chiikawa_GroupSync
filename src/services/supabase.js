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
