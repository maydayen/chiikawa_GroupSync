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
    subtitle: 'Periwinkle · Blue · Lavender',
    swatches: ['#A8C7FA', '#C7B8FA', '#E5EDFF'],
    previewBg:
      'radial-gradient(ellipse 72% 88% at 14% 12%, rgba(98, 150, 255, 0.44), transparent 70%), radial-gradient(ellipse 68% 82% at 88% 82%, rgba(149, 100, 246, 0.36), transparent 72%), linear-gradient(155deg, #edf2ff 0%, #f1eeff 52%, #eef4ff 100%)'
  },
  {
    id: 'sage',
    name: 'Misty Sage',
    collection: 'classic',
    subtitle: 'Sage · Eucalyptus · Ivory',
    swatches: ['#9DCDB5', '#C2E0D4', '#F1F7F4'],
    previewBg:
      'radial-gradient(ellipse 72% 88% at 16% 12%, rgba(132, 194, 165, 0.44), transparent 70%), radial-gradient(ellipse 68% 82% at 88% 84%, rgba(176, 214, 198, 0.38), transparent 72%), linear-gradient(155deg, #ecf6f1 0%, #f2f8f5 52%, #f7faf8 100%)'
  },
  {
    id: 'sand',
    name: 'Warm Sand',
    collection: 'classic',
    subtitle: 'Oat · Honey · Cream',
    swatches: ['#E8CE9E', '#F3E1BD', '#FAF6EE'],
    previewBg:
      'radial-gradient(ellipse 72% 88% at 16% 12%, rgba(232, 200, 146, 0.46), transparent 70%), radial-gradient(ellipse 68% 82% at 88% 84%, rgba(242, 220, 178, 0.4), transparent 72%), linear-gradient(155deg, #faf4e8 0%, #fcf7ee 52%, #fdfaf3 100%)'
  },
  {
    id: 'rose',
    name: 'Soft Rose',
    collection: 'classic',
    subtitle: 'Dusty Rose · Petal · Mist',
    swatches: ['#EBB6C4', '#F5D2DC', '#FBF2F5'],
    previewBg:
      'radial-gradient(ellipse 72% 88% at 16% 12%, rgba(235, 174, 192, 0.46), transparent 70%), radial-gradient(ellipse 68% 82% at 88% 84%, rgba(244, 202, 216, 0.4), transparent 72%), linear-gradient(155deg, #fdf0f4 0%, #fcf3f6 52%, #fef7f9 100%)'
  },
  {
    id: 'slate',
    name: 'Slate Mist',
    collection: 'classic',
    subtitle: 'Slate · Cloud · Silver',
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
    subtitle: 'Pastel pink · Lavender · Aqua',
    swatches: ['#F6B8D6', '#C6B6F7', '#9AE4E8'],
    previewBg:
      'radial-gradient(ellipse 76% 86% at 12% 14%, rgba(249, 184, 216, 0.62), transparent 68%), radial-gradient(ellipse 74% 82% at 88% 20%, rgba(194, 178, 248, 0.56), transparent 68%), radial-gradient(ellipse 76% 84% at 48% 96%, rgba(148, 228, 232, 0.56), transparent 70%), linear-gradient(160deg, #fdf2f8 0%, #f5f1fe 52%, #eefafc 100%)'
  },
  {
    id: 'sunset-sorbet',
    name: 'Sunset Sorbet',
    collection: 'special',
    subtitle: 'Peach · Rose · Butter yellow',
    swatches: ['#FDC4A2', '#F7B0C6', '#FDE9A4'],
    previewBg:
      'radial-gradient(ellipse 76% 86% at 12% 14%, rgba(253, 194, 160, 0.64), transparent 68%), radial-gradient(ellipse 72% 82% at 88% 22%, rgba(247, 174, 196, 0.54), transparent 68%), radial-gradient(ellipse 78% 84% at 44% 96%, rgba(254, 234, 164, 0.64), transparent 70%), linear-gradient(160deg, #fff5ee 0%, #fdf1f4 50%, #fffbeb 100%)'
  },
  {
    id: 'cotton-candy',
    name: 'Cotton Candy',
    collection: 'special',
    subtitle: 'Soft pink · Sky blue · Lilac',
    swatches: ['#FABEE0', '#9ED4FC', '#D2BCFC'],
    previewBg:
      'radial-gradient(ellipse 76% 86% at 12% 16%, rgba(250, 190, 224, 0.62), transparent 68%), radial-gradient(ellipse 74% 84% at 88% 18%, rgba(158, 212, 252, 0.62), transparent 68%), radial-gradient(ellipse 76% 84% at 50% 96%, rgba(210, 188, 252, 0.56), transparent 70%), linear-gradient(160deg, #fef2f8 0%, #eff6ff 52%, #f6f0fe 100%)'
  },
  {
    id: 'morning-dew',
    name: 'Morning Dew',
    collection: 'special',
    subtitle: 'Mint · Cyan · Cream',
    swatches: ['#A2E6C8', '#9AE2F0', '#F8EDC8'],
    previewBg:
      'radial-gradient(ellipse 76% 86% at 12% 14%, rgba(160, 232, 200, 0.62), transparent 68%), radial-gradient(ellipse 74% 82% at 88% 22%, rgba(152, 226, 240, 0.58), transparent 68%), radial-gradient(ellipse 78% 84% at 48% 96%, rgba(250, 238, 200, 0.66), transparent 70%), linear-gradient(160deg, #effaf5 0%, #edf9fc 50%, #fcf9ef 100%)'
  },
  {
    id: 'golden-hour',
    name: 'Golden Hour',
    collection: 'special',
    subtitle: 'Champagne · Apricot · Blush',
    swatches: ['#F6E2B2', '#FCC8A2', '#F6C2CE'],
    previewBg:
      'radial-gradient(ellipse 76% 86% at 14% 12%, rgba(248, 228, 178, 0.68), transparent 68%), radial-gradient(ellipse 74% 82% at 88% 24%, rgba(252, 200, 160, 0.58), transparent 68%), radial-gradient(ellipse 76% 84% at 48% 96%, rgba(246, 194, 206, 0.58), transparent 70%), linear-gradient(160deg, #fdf9ee 0%, #fdf4ec 52%, #fcf2f4 100%)'
  },
  {
    id: 'moonstone',
    name: 'Moonstone',
    collection: 'special',
    subtitle: 'Icy blue · Silver · Violet',
    swatches: ['#A8D2FA', '#CCD6E6', '#C4B6F6'],
    previewBg:
      'radial-gradient(ellipse 76% 86% at 12% 14%, rgba(168, 210, 250, 0.62), transparent 68%), radial-gradient(ellipse 74% 82% at 88% 22%, rgba(202, 214, 232, 0.62), transparent 68%), radial-gradient(ellipse 76% 84% at 50% 96%, rgba(196, 180, 246, 0.58), transparent 70%), linear-gradient(160deg, #eff6fe 0%, #f3f5f9 50%, #f3f0fc 100%)'
  }
]

export const ALL_THEMES = [...CLASSIC_THEMES, ...SPECIAL_EDITION_THEMES]

const VALID_IDS = new Set(ALL_THEMES.map((t) => t.id))

export function normalizeThemeId(candidate) {
  return typeof candidate === 'string' && VALID_IDS.has(candidate)
    ? candidate
    : DEFAULT_THEME_ID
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
    classicThemes: CLASSIC_THEMES,
    specialThemes: SPECIAL_EDITION_THEMES,
    setTheme,
    resetTheme
  }
})
