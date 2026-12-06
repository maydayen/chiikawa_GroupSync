import { inflateRawSync, inflateSync } from 'node:zlib'

// =============================================================================
// Lightweight zero-dependency PDF text & date extractor for Node.js.
// Handles uncompressed and /FlateDecode compressed content streams, literal
// strings (...) Tj, TJ arrays [...] TJ, hex strings <...> Tj, and basic
// /ToUnicode CMap mappings found in Word, Google Docs, Canva, and LaTeX PDFs.
// =============================================================================

function decodePdfLiteral(raw) {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch !== '\\') {
      out += ch
      continue
    }
    const next = raw[++i]
    if (next === undefined) break
    if (next === 'n') out += '\n'
    else if (next === 'r') out += '\r'
    else if (next === 't') out += '\t'
    else if (next === 'b') out += '\b'
    else if (next === 'f') out += '\f'
    else if (next === '(' || next === ')' || next === '\\') out += next
    else if (next === '\r' || next === '\n') {
      if (next === '\r' && raw[i + 1] === '\n') i++
    } else if (/[0-7]/.test(next)) {
      let oct = next
      if (/[0-7]/.test(raw[i + 1] || '')) oct += raw[++i]
      if (/[0-7]/.test(raw[i + 1] || '')) oct += raw[++i]
      const code = parseInt(oct, 8)
      if (code >= 32 || code === 9 || code === 10) out += String.fromCharCode(code)
    } else {
      out += next
    }
  }
  return out
}

function parseToUnicodeCMap(streamText) {
  const map = new Map()
  if (!streamText.includes('begincmap') && !streamText.includes('beginbfchar') && !streamText.includes('beginbfrange')) {
    return map
  }

  // Parse <src> <dst> pairs inside beginbfchar ... endbfchar
  const bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g
  let m
  while ((m = bfcharRe.exec(streamText))) {
    const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g
    let p
    while ((p = pairRe.exec(m[1]))) {
      const src = p[1].toUpperCase()
      const dst = decodeHexToUnicode(p[2])
      if (dst) map.set(src, dst)
    }
  }

  // Parse <start> <end> <dst> inside beginbfrange ... endbfrange
  const bfrangeRe = /beginbfrange([\s\S]*?)endbfrange/g
  while ((m = bfrangeRe.exec(streamText))) {
    const lineRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g
    let r
    while ((r = lineRe.exec(m[1]))) {
      const start = parseInt(r[1], 16)
      const end = parseInt(r[2], 16)
      const dstStart = parseInt(r[3], 16)
      const width = r[1].length
      if (end >= start && end - start <= 256) {
        for (let code = start; code <= end; code++) {
          const key = code.toString(16).toUpperCase().padStart(width, '0')
          map.set(key, String.fromCodePoint(dstStart + (code - start)))
        }
      }
    }
  }

  return map
}

function decodeHexToUnicode(hex) {
  const clean = String(hex || '').replace(/\s+/g, '')
  if (!clean) return ''
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean
  // UTF-16BE BOM or 4-hex-digit glyph unicode
  if (padded.toUpperCase().startsWith('FEFF')) {
    let out = ''
    for (let i = 4; i + 3 < padded.length; i += 4) {
      out += String.fromCharCode(parseInt(padded.slice(i, i + 4), 16))
    }
    return out
  }
  if (padded.length === 4) {
    const cp = parseInt(padded, 16)
    return cp >= 32 || cp === 9 || cp === 10 ? String.fromCharCode(cp) : ''
  }
  let out = ''
  for (let i = 0; i + 1 < padded.length; i += 2) {
    const byte = parseInt(padded.slice(i, i + 2), 16)
    if (byte >= 32 && byte <= 126) out += String.fromCharCode(byte)
    else if (byte === 9 || byte === 10) out += ' '
  }
  return out
}

function decodeHexStringWithCMap(hex, cmap) {
  const clean = String(hex || '').replace(/\s+/g, '').toUpperCase()
  if (!clean) return ''
  if (cmap && cmap.size > 0) {
    // Try 4-hex-digit (2-byte CID) lookup first, then 2-hex-digit lookup
    if (clean.length % 4 === 0) {
      let out = ''
      let hits = 0
      for (let i = 0; i < clean.length; i += 4) {
        const key = clean.slice(i, i + 4)
        if (cmap.has(key)) {
          out += cmap.get(key)
          hits++
        }
      }
      if (hits > 0) return out
    }
    if (clean.length % 2 === 0) {
      let out = ''
      let hits = 0
      for (let i = 0; i < clean.length; i += 2) {
        const key = clean.slice(i, i + 2)
        if (cmap.has(key)) {
          out += cmap.get(key)
          hits++
        }
      }
      if (hits > 0) return out
    }
  }
  return decodeHexToUnicode(clean)
}

function extractTextFromContentStream(streamText, cmap) {
  const chunks = []
  let i = 0
  const len = streamText.length

  while (i < len) {
    const btIdx = streamText.indexOf('BT', i)
    if (btIdx === -1) break
    const etIdx = streamText.indexOf('ET', btIdx + 2)
    if (etIdx === -1) break
    const block = streamText.slice(btIdx + 2, etIdx)
    i = etIdx + 2

    const lineParts = []
    let j = 0
    while (j < block.length) {
      const ch = block[j]
      if (ch === '(') {
        let depth = 1
        let k = j + 1
        while (k < block.length && depth > 0) {
          if (block[k] === '\\') { k += 2; continue }
          if (block[k] === '(') depth++
          else if (block[k] === ')') depth--
          k++
        }
        const literal = decodePdfLiteral(block.slice(j + 1, k - 1))
        if (literal) lineParts.push(literal)
        j = k
      } else if (ch === '<' && block[j + 1] !== '<') {
        const end = block.indexOf('>', j + 1)
        if (end === -1) break
        const decoded = decodeHexStringWithCMap(block.slice(j + 1, end), cmap)
        if (decoded) lineParts.push(decoded)
        j = end + 1
      } else if (ch === 'T' && (block[j + 1] === 'd' || block[j + 1] === 'D' || block[j + 1] === '*' || block[j + 1] === 'm')) {
        lineParts.push('\n')
        j += 2
      } else {
        j++
      }
    }

    const joined = lineParts.join('').replace(/[ \t]+/g, ' ').replace(/\n\s+/g, '\n').trim()
    if (joined) chunks.push(joined)
  }

  return chunks.join('\n')
}

function isReadableText(str) {
  const clean = String(str || '').trim()
  if (clean.length < 40) return false
  const letters = (clean.match(/[A-Za-z0-9]/g) || []).length
  const printable = (clean.match(/[\x20-\x7E\n\r\t]/g) || []).length
  return letters >= 20 && printable / clean.length >= 0.78
}

/**
 * Extract readable text from a base64-encoded PDF buffer without external packages.
 * Returns empty string if the PDF is scanned/image-only or uses unsupported encoding.
 */
export function extractPdfTextFromBase64(base64 = '') {
  try {
    const cleaned = String(base64 || '').replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '')
    if (!cleaned) return ''
    const buf = Buffer.from(cleaned, 'base64')
    if (buf.length < 16 || !buf.subarray(0, 16).toString('latin1').includes('%PDF')) return ''

    const latin = buf.toString('latin1')
    const decodedStreams = []
    const globalCMap = new Map()

    let pos = 0
    while (pos < latin.length) {
      const sIdx = latin.indexOf('stream', pos)
      if (sIdx === -1) break
      const dictLookback = latin.slice(Math.max(0, sIdx - 400), sIdx)
      let start = sIdx + 6
      if (latin[start] === '\r' && latin[start + 1] === '\n') start += 2
      else if (latin[start] === '\n' || latin[start] === '\r') start += 1

      const eIdx = latin.indexOf('endstream', start)
      if (eIdx === -1) break
      pos = eIdx + 9

      const rawSlice = buf.subarray(start, eIdx)
      if (!rawSlice.length || rawSlice.length > 4 * 1024 * 1024) continue

      let text = ''
      const isFlate = /\/FlateDecode\b/.test(dictLookback)
      if (isFlate) {
        try {
          text = inflateSync(rawSlice).toString('latin1')
        } catch {
          try {
            text = inflateRawSync(rawSlice).toString('latin1')
          } catch {
            continue
          }
        }
      } else {
        text = rawSlice.toString('latin1')
      }

      if (text.includes('begincmap') || text.includes('beginbfchar') || text.includes('beginbfrange')) {
        const map = parseToUnicodeCMap(text)
        for (const [k, v] of map.entries()) globalCMap.set(k, v)
      } else if (text.includes('BT') && (text.includes('Tj') || text.includes('TJ'))) {
        decodedStreams.push(text)
      }
    }

    const extracted = decodedStreams
      .map((s) => extractTextFromContentStream(s, globalCMap))
      .filter(Boolean)
      .join('\n\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()

    return isReadableText(extracted) ? extracted.slice(0, 24000) : ''
  } catch {
    return ''
  }
}

const MONTHS = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12'
}

/**
 * Parse a flexible human-readable date string into YYYY-MM-DD:
 * supports "2026-12-31", "December 31, 2026", "Dec 31, 2026", "31 December 2026", "31 Dec 2026".
 */
export function parseFlexibleDate(raw = '') {
  const str = String(raw || '').trim()
  if (!str) return ''
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(str)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`

  const mdy = /\b([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/.exec(str)
  if (mdy) {
    const mm = MONTHS[mdy[1].toLowerCase()]
    if (mm) return `${mdy[3]}-${mm}-${String(Number(mdy[2])).padStart(2, '0')}`
  }

  const dmy = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9}),?\s+(\d{4})\b/.exec(str)
  if (dmy) {
    const mm = MONTHS[dmy[2].toLowerCase()]
    if (mm) return `${dmy[3]}-${mm}-${String(Number(dmy[1])).padStart(2, '0')}`
  }

  return ''
}

/**
 * Extract the authoritative final deadline date (YYYY-MM-DD) from an assignment
 * brief or rubric text when explicit projectDue was not provided.
 */
export function extractDeadlineFromText(text = '') {
  const src = String(text || '')
  if (!src.trim()) return ''

  // Priority 1: Explicit labeled deadline lines ("Final Deadline: December 31, 2026", "Due Date: ...", "Submitted by ...")
  const labeledPatterns = [
    /(?:final\s+deadline|submission\s+deadline|project\s+deadline|official\s+deadline|due\s+date|submit(?:ted)?\s+by)\s*[:\-]?\s*([^\n]{6,60})/gi
  ]
  for (const re of labeledPatterns) {
    let m
    while ((m = re.exec(src))) {
      const parsed = parseFlexibleDate(m[1])
      if (parsed) return parsed
    }
  }

  // Priority 2: Latest explicit calendar date mentioned across milestone table/brief
  const dateMatches = []
  const allDatesRe = /\b(?:\d{4}-\d{2}-\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?),?\s+\d{4})\b/gi
  let dm
  while ((dm = allDatesRe.exec(src))) {
    const parsed = parseFlexibleDate(dm[0])
    if (parsed) dateMatches.push(parsed)
  }
  if (dateMatches.length) {
    dateMatches.sort()
    return dateMatches[dateMatches.length - 1]
  }
  return ''
}
