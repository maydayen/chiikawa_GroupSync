import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL || ''
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || ''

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
