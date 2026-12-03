import { defineStore } from 'pinia'
import { supabase, isDemoMode } from '../services/supabase.js'

export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null,
    ready: false,
    loading: false,
    error: ''
  }),
  getters: {
    isSignedIn: (s) => !!s.user,
    displayName: (s) => {
      const meta = s.user?.user_metadata || {}
      return meta.full_name || meta.name || s.user?.email?.split('@')[0] || ''
    }
  },
  actions: {
    async init() {
      if (isDemoMode) {
        this.ready = true
        return
      }
      const { data } = await supabase.auth.getSession()
      this.user = data.session?.user || null
      supabase.auth.onAuthStateChange((_event, session) => {
        this.user = session?.user || null
      })
      this.ready = true
    },
    async signInWithGoogle() {
      if (isDemoMode) return false
      this.error = ''
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin + window.location.pathname + '#/dashboard' }
      })
      if (error) {
        this.error = error.message
        return false
      }
      return true
    },
    async signInWithMagicLink(email) {
      if (isDemoMode) return false
      this.loading = true
      this.error = ''
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: window.location.origin + window.location.pathname + '#/dashboard' }
      })
      this.loading = false
      if (error) {
        this.error = error.message
        return false
      }
      return true
    },
    async signOut() {
      if (!isDemoMode) await supabase.auth.signOut()
      this.user = null
    }
  }
})
