import test from 'node:test'
import assert from 'node:assert/strict'
import { submitLogin } from './loginAuth.js'

const fields = { email: ' person@example.com ', password: 'test-password', redirectTo: 'https://example.com/#/login' }
test('sign-in requires a real session and preserves provider failures', async () => {
  await assert.rejects(submitLogin(null, 'signin', fields), /not configured/)
  await assert.rejects(submitLogin({ auth: { signInWithPassword: async () => ({ data: {} }) } }, 'signin', fields), /not completed/)
  const failure = new Error('Invalid login credentials')
  await assert.rejects(submitLogin({ auth: { signInWithPassword: async () => ({ error: failure }) } }, 'signin', fields), failure)
  const session = { user: { id: 'test-user' } }
  const client = { auth: { signInWithPassword: async credentials => {
    assert.deepEqual(credentials, { email: 'person@example.com', password: fields.password })
    return { data: { session } }
  } } }
  assert.equal((await submitLogin(client, 'signin', fields)).session, session)
})
test('account confirmation does not become an authenticated session', async () => {
  const client = { auth: { signUp: async input => {
    assert.equal(input.options.emailRedirectTo, fields.redirectTo)
    return { data: { user: { id: 'unconfirmed' }, session: null } }
  } } }
  const result = await submitLogin(client, 'signup', fields)
  assert.equal(result.session, null)
  assert.match(result.message, /confirmation link/)
})
test('password reset returns to the login recovery form without signing in', async () => {
  const client = { auth: { resetPasswordForEmail: async (email, options) => {
    assert.equal(email, 'person@example.com')
    assert.equal(options.redirectTo, 'https://example.com/#/login?mode=recovery')
    return { data: {} }
  } } }
  const result = await submitLogin(client, 'reset', fields)
  assert.equal(result.session, null)
  assert.match(result.message, /If an account exists/)
})
test('password updates require a session and propagate rejected updates', async () => {
  const client = { auth: { getSession: async () => ({ data: { session: null } }) } }
  await assert.rejects(submitLogin(client, 'recovery', fields), /reset link/)
  client.auth.getSession = async () => ({ data: { session: { user: { id: 'test-user' } } } })
  client.auth.updateUser = async () => ({ error: new Error('Password is too weak') })
  await assert.rejects(submitLogin(client, 'recovery', fields), /too weak/)
  client.auth.updateUser = async input => {
    assert.deepEqual(input, { password: fields.password })
    return { data: { user: { id: 'test-user' } } }
  }
  assert.match((await submitLogin(client, 'recovery', fields)).message, /Password updated/)
})
