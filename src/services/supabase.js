import { createClient } from '@supabase/supabase-js'

// Works in Vite (import.meta.env) and in plain Node (tests): Node supplies
// env vars directly, and import.meta.env exists but is empty there.
function env(key) {
  try {
    return import.meta.env?.[key] ?? process.env?.[key] ?? ''
  } catch {
    return ''
  }
}

const url = env('VITE_SUPABASE_URL')
const anonKey = env('VITE_SUPABASE_ANON_KEY')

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
