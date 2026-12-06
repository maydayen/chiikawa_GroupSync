export const LOGIN_ENVIRONMENTS = Object.freeze(['morning', 'daytime', 'evening', 'night'])

export const LOGIN_ENV_CHECK_INTERVAL_MS = 30_000

export const LOGIN_ENVIRONMENT_COPY = Object.freeze({
  morning: Object.freeze({
    greeting: 'Good morning!',
    subtitle: "Hi, I'm Syncy — ready for a fresh start."
  }),
  daytime: Object.freeze({
    greeting: 'Good afternoon!',
    subtitle: "Hi, I'm Syncy — your little corner of calm."
  }),
  evening: Object.freeze({
    greeting: 'Good evening!',
    subtitle: "Hi, I'm Syncy — settling into a golden evening."
  }),
  night: Object.freeze({
    greeting: 'Good evening!',
    subtitle: "Hi, I'm Syncy — a calm space whenever you drop by."
  })
})

/**
 * Determine Syncy's login habitat phase from a local Date instance.
 * - Morning: 05:00–10:59
 * - Daytime: 11:00–16:59
 * - Evening: 17:00–18:59
 * - Night:   19:00–04:59
 */
export function resolveLoginEnvironment(date = new Date()) {
  const safeDate = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date()
  const hour = safeDate.getHours()
  if (hour >= 5 && hour < 11) return 'morning'
  if (hour >= 11 && hour < 17) return 'daytime'
  if (hour >= 17 && hour < 19) return 'evening'
  return 'night'
}

/**
 * Validate an optional dev-only preview override value.
 */
export function normalizeLoginEnvironment(value) {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return LOGIN_ENVIRONMENTS.includes(normalized) ? normalized : null
}

/**
 * Resolve development-only `?scene=` Vue Router query preview override.
 * Always returns null outside development mode so production ignores preview params.
 */
export function resolveDevScenePreview(query, isDev = false) {
  if (!isDev || !query || typeof query !== 'object') return null
  const raw = Array.isArray(query.scene) ? query.scene[0] : query.scene
  return normalizeLoginEnvironment(typeof raw === 'string' ? raw : '')
}

/**
 * Return greeting copy for the given environment phase.
 */
export function getLoginEnvironmentCopy(phase) {
  return LOGIN_ENVIRONMENT_COPY[phase] || LOGIN_ENVIRONMENT_COPY.daytime
}
