import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import {
  PROFILE_PREF_KEY,
  DEFAULT_THEME_ID,
  CLASSIC_THEMES,
  SPECIAL_EDITION_THEMES,
  ALL_THEMES,
  LEGACY_THEME_MAP,
  normalizeThemeId,
  readStoredPreferences,
  writeStoredPreferences,
  readStoredTheme,
  useThemeStore
} from '../src/stores/theme.js'

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  }
}

test('simplified theme collections contain 3 Classic and 3 Special Edition themes including Midnight Aurora', () => {
  assert.equal(DEFAULT_THEME_ID, 'aurora')
  assert.deepEqual(
    CLASSIC_THEMES.map((t) => t.id),
    ['aurora', 'sage', 'slate']
  )
  assert.equal(CLASSIC_THEMES[0].name, 'Original Aurora')

  assert.deepEqual(
    SPECIAL_EDITION_THEMES.map((t) => t.id),
    ['daydream', 'sunset-sorbet', 'midnight-aurora']
  )

  const midnight = SPECIAL_EDITION_THEMES.find((t) => t.id === 'midnight-aurora')
  assert.equal(midnight.isDark, true)
  assert.equal(midnight.name, 'Midnight Aurora')

  for (const theme of SPECIAL_EDITION_THEMES) {
    assert.equal(theme.collection, 'special')
    assert.equal(theme.swatches.length, 3)
    const radialMatches = theme.previewBg.match(/radial-gradient\(/g) || []
    assert.ok(radialMatches.length >= 3, `${theme.name} should use layered CSS radial gradients`)
  }

  assert.equal(ALL_THEMES.length, 6)
})

test('normalizeThemeId gracefully maps removed legacy themes and falls back to aurora for unknown values', () => {
  assert.equal(normalizeThemeId('daydream'), 'daydream')
  assert.equal(normalizeThemeId('midnight-aurora'), 'midnight-aurora')
  assert.equal(normalizeThemeId('sand'), 'sunset-sorbet')
  assert.equal(normalizeThemeId('golden-hour'), 'sunset-sorbet')
  assert.equal(normalizeThemeId('rose'), 'daydream')
  assert.equal(normalizeThemeId('cotton-candy'), 'daydream')
  assert.equal(normalizeThemeId('morning-dew'), 'sage')
  assert.equal(normalizeThemeId('moonstone'), 'slate')
  assert.equal(normalizeThemeId('unknown-theme'), 'aurora')
  assert.equal(normalizeThemeId(null), 'aurora')
  assert.equal(normalizeThemeId(undefined), 'aurora')
  for (const mapped of Object.values(LEGACY_THEME_MAP)) {
    assert.ok(ALL_THEMES.some((t) => t.id === mapped))
  }
})

test('theme persistence shares PROFILE_PREF_KEY without clobbering existing profile preferences', () => {
  const storage = createMemoryStorage({
    [PROFILE_PREF_KEY]: JSON.stringify({
      timezone: 'Asia/Singapore',
      startOfWeek: 'Sunday',
      notifications: 'mentions',
      density: 'compact',
      theme: 'moonstone'
    })
  })

  // Legacy saved theme resolves cleanly to closest remaining theme
  assert.equal(readStoredTheme(storage), 'slate')
  writeStoredPreferences({ theme: 'midnight-aurora' }, storage)

  const saved = readStoredPreferences(storage)
  assert.equal(saved.theme, 'midnight-aurora')
  assert.equal(saved.timezone, 'Asia/Singapore')
  assert.equal(saved.startOfWeek, 'Sunday')
  assert.equal(saved.notifications, 'mentions')
  assert.equal(saved.density, 'compact')
  assert.equal(readStoredTheme(storage), 'midnight-aurora')
})

test('useThemeStore switches themes immediately, exposes isDark, and resets cleanly to Original Aurora', () => {
  const prevStorage = globalThis.localStorage
  globalThis.localStorage = createMemoryStorage({
    [PROFILE_PREF_KEY]: JSON.stringify({ timezone: 'Asia/Kuala_Lumpur' })
  })
  try {
    setActivePinia(createPinia())
    const store = useThemeStore()
    assert.equal(store.themeId, 'aurora')
    assert.equal(store.isDefault, true)
    assert.equal(store.isDark, false)

    store.setTheme('midnight-aurora')
    assert.equal(store.themeId, 'midnight-aurora')
    assert.equal(store.currentTheme.name, 'Midnight Aurora')
    assert.equal(store.isDark, true)
    assert.equal(store.isDefault, false)
    assert.equal(readStoredTheme(globalThis.localStorage), 'midnight-aurora')

    store.setTheme('cotton-candy')
    assert.equal(store.themeId, 'daydream')
    assert.equal(store.isDark, false)

    store.resetTheme()
    assert.equal(store.themeId, 'aurora')
    assert.equal(store.isDefault, true)
    assert.equal(store.isDark, false)
    assert.equal(readStoredPreferences(globalThis.localStorage).timezone, 'Asia/Kuala_Lumpur')
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prevStorage
  }
})
