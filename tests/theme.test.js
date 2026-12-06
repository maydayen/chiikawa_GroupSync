import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import {
  PROFILE_PREF_KEY,
  DEFAULT_THEME_ID,
  CLASSIC_THEMES,
  SPECIAL_EDITION_THEMES,
  ALL_THEMES,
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

test('theme collections include Original Aurora default and all 6 Special Edition mesh themes', () => {
  assert.equal(DEFAULT_THEME_ID, 'aurora')
  assert.equal(CLASSIC_THEMES[0].id, 'aurora')
  assert.equal(CLASSIC_THEMES[0].name, 'Original Aurora')

  const specialIds = SPECIAL_EDITION_THEMES.map((t) => t.id)
  assert.deepEqual(specialIds, [
    'daydream',
    'sunset-sorbet',
    'cotton-candy',
    'morning-dew',
    'golden-hour',
    'moonstone'
  ])

  for (const theme of SPECIAL_EDITION_THEMES) {
    assert.equal(theme.collection, 'special')
    assert.equal(theme.swatches.length, 3)
    const radialMatches = theme.previewBg.match(/radial-gradient\(/g) || []
    assert.ok(radialMatches.length >= 3, `${theme.name} should use layered CSS radial gradients`)
  }

  assert.equal(ALL_THEMES.length, CLASSIC_THEMES.length + SPECIAL_EDITION_THEMES.length)
})

test('normalizeThemeId falls back to aurora for invalid values', () => {
  assert.equal(normalizeThemeId('daydream'), 'daydream')
  assert.equal(normalizeThemeId('moonstone'), 'moonstone')
  assert.equal(normalizeThemeId('unknown-theme'), 'aurora')
  assert.equal(normalizeThemeId(null), 'aurora')
  assert.equal(normalizeThemeId(undefined), 'aurora')
})

test('theme persistence shares PROFILE_PREF_KEY without clobbering existing profile preferences', () => {
  const storage = createMemoryStorage({
    [PROFILE_PREF_KEY]: JSON.stringify({
      timezone: 'Asia/Singapore',
      startOfWeek: 'Sunday',
      notifications: 'mentions',
      density: 'compact'
    })
  })

  assert.equal(readStoredTheme(storage), 'aurora')
  writeStoredPreferences({ theme: 'golden-hour' }, storage)

  const saved = readStoredPreferences(storage)
  assert.equal(saved.theme, 'golden-hour')
  assert.equal(saved.timezone, 'Asia/Singapore')
  assert.equal(saved.startOfWeek, 'Sunday')
  assert.equal(saved.notifications, 'mentions')
  assert.equal(saved.density, 'compact')
  assert.equal(readStoredTheme(storage), 'golden-hour')
})

test('useThemeStore switches themes immediately and resets cleanly to Original Aurora', () => {
  const prevStorage = globalThis.localStorage
  globalThis.localStorage = createMemoryStorage({
    [PROFILE_PREF_KEY]: JSON.stringify({ timezone: 'Asia/Kuala_Lumpur' })
  })
  try {
    setActivePinia(createPinia())
    const store = useThemeStore()
    assert.equal(store.themeId, 'aurora')
    assert.equal(store.isDefault, true)

    store.setTheme('cotton-candy')
    assert.equal(store.themeId, 'cotton-candy')
    assert.equal(store.currentTheme.name, 'Cotton Candy')
    assert.equal(store.isDefault, false)
    assert.equal(readStoredTheme(globalThis.localStorage), 'cotton-candy')

    store.setTheme('invalid-id')
    assert.equal(store.themeId, 'aurora')

    store.setTheme('sunset-sorbet')
    assert.equal(store.themeId, 'sunset-sorbet')

    store.resetTheme()
    assert.equal(store.themeId, 'aurora')
    assert.equal(store.isDefault, true)
    assert.equal(readStoredPreferences(globalThis.localStorage).timezone, 'Asia/Kuala_Lumpur')
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prevStorage
  }
})
