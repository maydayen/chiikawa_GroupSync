// Login-only adapter over the application's existing Supabase client.
export async function submitLogin(client, mode, { email, password, redirectTo }) {
  if (!client) throw new Error('Account sign-in is not configured in this preview. You can still explore the demo.')
  let result
  if (mode === 'reset') {
    result = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${redirectTo}?mode=recovery` })
  } else if (mode === 'recovery') {
    const { data, error } = await client.auth.getSession()
    if (error) throw error
    if (!data.session) throw new Error('Open the password reset link from your email first.')
    result = await client.auth.updateUser({ password })
  } else if (mode === 'signup') {
    result = await client.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: redirectTo } })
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
