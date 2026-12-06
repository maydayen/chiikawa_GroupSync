import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

export const PROFILE_PREF_KEY = 'synkita-profile-preferences'
export const DEFAULT_THEME_ID = 'aurora'

export const CLASSIC_THEMES = [
  {
    id: 'aurora',
    name: 'Original Aurora',
    collection: 'classic',
    isDefault: true,
    isDark: false,
    subtitle: 'Periwinkle, blue and lavender',
    swatches: ['#A8C7FA', '#C7B8FA', '#E5EDFF'],
    previewBg:
      'radial-gradient(ellipse 72% 88% at 14% 12%, rgba(98, 150, 255, 0.44), transparent 70%), radial-gradient(ellipse 68% 82% at 88% 82%, rgba(149, 100, 246, 0.36), transparent 72%), linear-gradient(155deg, #edf2ff 0%, #f1eeff 52%, #eef4ff 100%)'
  },
  {
    id: 'sage',
    name: 'Misty Sage',
    collection: 'classic',
    isDark: false,
    subtitle: 'Soft sage, eucalyptus and ivory',
    swatches: ['#9DCDB5', '#C2E0D4', '#F1F7F4'],
    previewBg:
      'radial-gradient(ellipse 72% 88% at 16% 12%, rgba(132, 194, 165, 0.44), transparent 70%), radial-gradient(ellipse 68% 82% at 88% 84%, rgba(176, 214, 198, 0.38), transparent 72%), linear-gradient(155deg, #ecf6f1 0%, #f2f8f5 52%, #f7faf8 100%)'
  },
  {
    id: 'slate',
    name: 'Slate Mist',
    collection: 'classic',
    isDark: false,
    subtitle: 'Cool slate, cloud and silver',
    swatches: ['#9FB4CE', '#C8D4E4', '#F0F4F8'],
    previewBg:
      'radial-gradient(ellipse 72% 88% at 16% 12%, rgba(148, 172, 202, 0.44), transparent 70%), radial-gradient(ellipse 68% 82% at 88% 84%, rgba(188, 202, 222, 0.38), transparent 72%), linear-gradient(155deg, #edf2f7 0%, #f2f5f9 52%, #f7f9fc 100%)'
  }
]

export const SPECIAL_EDITION_THEMES = [
  {
    id: 'daydream',
    name: 'Daydream',
    collection: 'special',
    isDark: false,
    subtitle: 'Pastel pink, lavender and aqua',
    swatches: ['#F6B8D6', '#C6B6F7', '#9AE4E8'],
    previewBg:
      'radial-gradient(ellipse 76% 86% at 12% 14%, rgba(249, 184, 216, 0.62), transparent 68%), radial-gradient(ellipse 74% 82% at 88% 20%, rgba(194, 178, 248, 0.56), transparent 68%), radial-gradient(ellipse 76% 84% at 48% 96%, rgba(148, 228, 232, 0.56), transparent 70%), linear-gradient(160deg, #fdf2f8 0%, #f5f1fe 52%, #eefafc 100%)'
  },
  {
    id: 'sunset-sorbet',
    name: 'Sunset Sorbet',
    collection: 'special',
    isDark: false,
    subtitle: 'Peach, rose and butter yellow',
    swatches: ['#FDC4A2', '#F7B0C6', '#FDE9A4'],
    previewBg:
      'radial-gradient(ellipse 76% 86% at 12% 14%, rgba(253, 194, 160, 0.64), transparent 68%), radial-gradient(ellipse 72% 82% at 88% 22%, rgba(247, 174, 196, 0.54), transparent 68%), radial-gradient(ellipse 78% 84% at 44% 96%, rgba(254, 234, 164, 0.64), transparent 70%), linear-gradient(160deg, #fff5ee 0%, #fdf1f4 50%, #fffbeb 100%)'
  },
  {
    id: 'midnight-aurora',
    name: 'Midnight Aurora',
    collection: 'special',
    isDark: true,
    subtitle: 'Deep indigo, aurora blue and luminous cyan',
    swatches: ['#171D30', '#416BC6', '#92DDEB'],
    previewBg:
      'radial-gradient(ellipse 74% 80% at 14% 12%, rgba(65, 107, 198, 0.72), transparent 68%), radial-gradient(ellipse 70% 78% at 88% 18%, rgba(165, 138, 224, 0.56), transparent 68%), radial-gradient(ellipse 76% 64% at 62% 102%, rgba(146, 221, 235, 0.42), transparent 68%), linear-gradient(162deg, #101522 0%, #171D30 54%, #1C2642 100%)'
  }
]

export const ALL_THEMES = [...CLASSIC_THEMES, ...SPECIAL_EDITION_THEMES]

/**
 * Graceful mapping for previously saved removed themes so returning users
 * seamlessly land on their closest remaining palette.
 */
export const LEGACY_THEME_MAP = {
  sand: 'sunset-sorbet',
  'warm-sand': 'sunset-sorbet',
  'golden-hour': 'sunset-sorbet',
  rose: 'daydream',
  'soft-rose': 'daydream',
  'cotton-candy': 'daydream',
  'morning-dew': 'sage',
  moonstone: 'slate'
}

const VALID_IDS = new Set(ALL_THEMES.map((t) => t.id))

export function normalizeThemeId(candidate) {
  if (typeof candidate !== 'string') return DEFAULT_THEME_ID
  if (VALID_IDS.has(candidate)) return candidate
  if (candidate in LEGACY_THEME_MAP) return LEGACY_THEME_MAP[candidate]
  return DEFAULT_THEME_ID
}

export function readStoredPreferences(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return {}
  try {
    const parsed = JSON.parse(storage.getItem(PROFILE_PREF_KEY) || '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function writeStoredPreferences(patch, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return
  try {
    const existing = readStoredPreferences(storage)
    storage.setItem(PROFILE_PREF_KEY, JSON.stringify({ ...existing, ...patch }))
    if(typeof window !== 'undefined')window.dispatchEvent(new Event('synkita-preferences'))
  } catch {
    // Storage may be unavailable in private browsing or restricted sandboxes
  }
}

export function readStoredTheme(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const prefs = readStoredPreferences(storage)
  return normalizeThemeId(prefs.theme)
}

export const useThemeStore = defineStore('theme', () => {
  const themeId = ref(readStoredTheme())

  const currentTheme = computed(
    () => ALL_THEMES.find((t) => t.id === themeId.value) || CLASSIC_THEMES[0]
  )
  const isDefault = computed(() => themeId.value === DEFAULT_THEME_ID)
  const isDark = computed(() => Boolean(currentTheme.value?.isDark))

  function setTheme(nextId) {
    const normalized = normalizeThemeId(nextId)
    themeId.value = normalized
    writeStoredPreferences({ theme: normalized })
    return normalized
  }

  function resetTheme() {
    return setTheme(DEFAULT_THEME_ID)
  }

  return {
    themeId,
    currentTheme,
    isDefault,
    isDark,
    classicThemes: CLASSIC_THEMES,
    specialThemes: SPECIAL_EDITION_THEMES,
    setTheme,
    resetTheme
  }
})
