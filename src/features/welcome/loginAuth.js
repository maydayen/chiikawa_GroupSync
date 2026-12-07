// Login-only adapter over the application's existing Supabase client.
export async function submitLogin(client, mode, { email, password, redirectTo }) {
  if (!client) throw new Error('Account sign-in is not configured yet. Please connect authentication to continue.')
  let result
  if (mode === 'reset') {
    result = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${redirectTo}?mode=recovery` })
  } else if (mode === 'recovery') {
    const { data, error } = await client.auth.getSession()
    if (error) throw error
    if (!data.session) throw new Error('Open the password reset link from your email first.')
    result = await client.auth.updateUser({ password })
  } else if (mode === 'signup') {
    const cleanEmail = email.trim()
    result = await client.auth.signUp({ email: cleanEmail, password, options: { emailRedirectTo: redirectTo } })
    const alreadyExistsErr = result.error && /already registered|already exists/i.test(String(result.error.message || ''))
    const obfuscatedExisting = !result.error && !result.data?.session && Array.isArray(result.data?.user?.identities) && result.data.user.identities.length === 0
    if (alreadyExistsErr || obfuscatedExisting) {
      if (typeof client.auth.resetPasswordForEmail === 'function') {
        const resetRes = await client.auth.resetPasswordForEmail(cleanEmail, { redirectTo: `${redirectTo}?mode=recovery` })
        if (resetRes?.error) throw resetRes.error
      }
      return {
        session: null,
        message: 'This email is already linked to an existing Google account. We’ve sent a verification link to your email — open it to set your password and enable email + password sign-in.'
      }
    }
  } else {
    result = await client.auth.signInWithPassword({ email: email.trim(), password })
  }
  if (result.error) throw result.error
  if (mode === 'signin' && !result.data?.session?.user) throw new Error('Sign-in was not completed. Please try again.')
  return {
    session: mode === 'signin' || mode === 'signup' ? result.data?.session : null,
    message: mode === 'reset' ? 'If an account exists for this email, a password reset link is on its way.'
      : mode === 'recovery' ? 'Password updated. You can now sign in with your new password.'
      : mode === 'signup' ? 'Check your email for the confirmation link before signing in.' : ''
  }
}
