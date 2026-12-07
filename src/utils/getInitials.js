// =====================================================================
// Global avatar-initials helper — the SINGLE source of truth for
// converting a person's display name or email into 2-letter initials.
//
// Rules:
//  • Email input: strip the local part (before '@'), replace separators
//    (._-) with spaces, then apply the name rules.
//  • Multi-word names: first letter of the FIRST word + first letter of
//    the LAST word. "Jun wei" → "JW", "May Yan" → "MY", "JS Chew" → "JC",
//    "Toh SheeThong" → "TS".
//  • Single-word names: use CamelCase capitals when present
//    ("SheeThong" → "ST"); otherwise the first two characters
//    ("Amelia" → "AM").
//  • Always uppercase, max 2 characters; unknown input → the caller's
//    fallback (default "??"). Single-character names pad with '?'.
// =====================================================================

// Split a display name or email local-part into words. camelCase runs are
// only split when the whole input is a single word (so "Toh SheeThong"
// keeps "SheeThong" as one word and yields T+S via the first/last rule).
function splitWords(input) {
  const words = String(input || '')
    .split(/[._\-@\s]+/)
    .map((w) => w.trim())
    .filter(Boolean)
  if (words.length > 1) return words
  // Single word: split camelCase boundaries ("SheeThong" → ["Shee","Thong"])
  return String(input || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[._\-@\s]+/)
    .map((w) => w.trim())
    .filter(Boolean)
}

export function getInitials(input, fallback = '??') {
  const raw = String(input || '').trim()
  if (!raw) return fallback
  // Email form: use the local part (before '@')
  const source = raw.includes('@') ? raw.split('@')[0] : raw
  const parts = splitWords(source)
  if (!parts.length) return fallback
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
  }
  const word = parts[0]
  return (word.slice(0, 2) + '?').slice(0, 2).toUpperCase()
}

export default getInitials
