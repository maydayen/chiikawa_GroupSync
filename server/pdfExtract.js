import { inflateRawSync, inflateSync } from 'node:zlib'

// =============================================================================
// Universal zero-dependency document extractor & structured fact parser
// Supports PDF (FlateDecode, per-font ToUnicode CMaps, coordinate-aware text &
// table reconstruction, multi-page tracking, scanned/garbled detection), DOCX
// (body, headers, footers, footnotes, tables), plain text / Markdown / CSV /
// JSON, plus domain-agnostic extraction of dates, milestones, rubrics, sections,
// deliverables, constraints, and document conflicts.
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

function decodeHexToUnicode(hex) {
  const clean = String(hex || '').replace(/\s+/g, '')
  if (!clean) return ''
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean
  // UTF-16BE BOM
  if (padded.toUpperCase().startsWith('FEFF')) {
    let out = ''
    for (let i = 4; i + 3 < padded.length; i += 4) {
      out += String.fromCharCode(parseInt(padded.slice(i, i + 4), 16))
    }
    return out
  }
  // Multi-codepoint UTF-16BE sequence (e.g., ToUnicode ligatures like "fi" = 00660069)
  if (padded.length >= 4 && padded.length % 4 === 0) {
    let out = ''
    let valid = true
    for (let i = 0; i < padded.length; i += 4) {
      const unit = parseInt(padded.slice(i, i + 4), 16)
      if (unit >= 0xD800 && unit <= 0xDBFF && i + 4 < padded.length) {
        const low = parseInt(padded.slice(i + 4, i + 8), 16)
        if (low >= 0xDC00 && low <= 0xDFFF) {
          out += String.fromCharCode(unit, low)
          i += 4
          continue
        }
      }
      if (unit >= 32 || unit === 9 || unit === 10) {
        out += String.fromCharCode(unit)
      } else {
        valid = false
        break
      }
    }
    if (valid && out) return out
  }
  let out = ''
  for (let i = 0; i + 1 < padded.length; i += 2) {
    const byte = parseInt(padded.slice(i, i + 2), 16)
    if (byte >= 32 && byte <= 126) out += String.fromCharCode(byte)
    else if (byte === 9 || byte === 10) out += ' '
  }
  return out
}

function parseToUnicodeCMap(streamText) {
  const map = new Map()
  const widths = new Set()
  if (!streamText.includes('begincmap') && !streamText.includes('beginbfchar') && !streamText.includes('beginbfrange')) {
    return { map, widths: [] }
  }

  // Parse codespacerange widths if present
  const csRe = /begincodespacerange([\s\S]*?)endcodespacerange/g
  let m
  while ((m = csRe.exec(streamText))) {
    const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g
    let p
    while ((p = pairRe.exec(m[1]))) {
      widths.add(p[1].length)
    }
  }

  // Parse <src> <dst> pairs inside beginbfchar ... endbfchar
  const bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g
  while ((m = bfcharRe.exec(streamText))) {
    const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g
    let p
    while ((p = pairRe.exec(m[1]))) {
      const src = p[1].toUpperCase()
      const dst = decodeHexToUnicode(p[2])
      if (dst) {
        map.set(src, dst)
        widths.add(src.length)
      }
    }
  }

  // Parse beginbfrange ... endbfrange (both scalar <dst> and array [<dst1> <dst2> ...])
  const bfrangeRe = /beginbfrange([\s\S]*?)endbfrange/g
  while ((m = bfrangeRe.exec(streamText))) {
    const body = m[1]
    // Array form: <start> <end> [<dst1> <dst2> ...]
    const arrRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]/g
    let ar
    while ((ar = arrRe.exec(body))) {
      const start = parseInt(ar[1], 16)
      const end = parseInt(ar[2], 16)
      const width = ar[1].length
      widths.add(width)
      const items = [...ar[3].matchAll(/<([0-9A-Fa-f]+)>/g)].map((x) => x[1])
      for (let idx = 0; idx < items.length && start + idx <= end; idx++) {
        const key = (start + idx).toString(16).toUpperCase().padStart(width, '0')
        const dst = decodeHexToUnicode(items[idx])
        if (dst) map.set(key, dst)
      }
    }
    // Scalar form: <start> <end> <dstStart>
    const scalarBody = body.replace(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[[\s\S]*?\]/g, '')
    const lineRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g
    let r
    while ((r = lineRe.exec(scalarBody))) {
      const start = parseInt(r[1], 16)
      const end = parseInt(r[2], 16)
      const dstStart = parseInt(r[3], 16)
      const width = r[1].length
      widths.add(width)
      if (end >= start && end - start <= 512) {
        for (let code = start; code <= end; code++) {
          const key = code.toString(16).toUpperCase().padStart(width, '0')
          try {
            map.set(key, String.fromCodePoint(dstStart + (code - start)))
          } catch {
            // Skip invalid codepoints safely
          }
        }
      }
    }
  }

  return { map, widths: [...widths].sort((a, b) => b - a) }
}

function decodeHexStringWithCMap(hex, cmapObj) {
  const clean = String(hex || '').replace(/\s+/g, '').toUpperCase()
  if (!clean) return ''
  const map = cmapObj instanceof Map ? cmapObj : cmapObj?.map
  const widths = Array.isArray(cmapObj?.widths) && cmapObj.widths.length
    ? cmapObj.widths
    : [4, 2]

  if (map && map.size > 0) {
    for (const width of widths) {
      if (width > 0 && clean.length % width === 0) {
        let out = ''
        let hits = 0
        for (let i = 0; i < clean.length; i += width) {
          const key = clean.slice(i, i + width)
          if (map.has(key)) {
            out += map.get(key)
            hits++
          } else {
            const fallback = decodeHexToUnicode(key)
            if (fallback) out += fallback
          }
        }
        if (hits > 0) return out
      }
    }
  }
  return decodeHexToUnicode(clean)
}

function inflatePdfStream(rawSlice, dictText) {
  const isFlate = /\/FlateDecode\b/.test(dictText)
  if (!isFlate) return rawSlice.toString('latin1')
  try {
    return inflateSync(rawSlice).toString('latin1')
  } catch {
    try {
      return inflateRawSync(rawSlice).toString('latin1')
    } catch {
      return ''
    }
  }
}

function parsePdfObjects(buf) {
  const latin = buf.toString('latin1')
  const objects = new Map()
  const objHeaderRe = /(?:^|[\r\n\s])(\d+)\s+\d+\s+obj\b/g
  let m

  while ((m = objHeaderRe.exec(latin))) {
    const objId = Number(m[1])
    const bodyStart = m.index + m[0].length
    // Find endobj while skipping over binary stream payloads
    const nextStream = latin.indexOf('stream', bodyStart)
    const nextEndObj = latin.indexOf('endobj', bodyStart)
    if (nextEndObj === -1) break

    if (nextStream !== -1 && nextStream < nextEndObj) {
      const dict = latin.slice(bodyStart, nextStream).trim()
      let streamStart = nextStream + 6
      if (latin[streamStart] === '\r' && latin[streamStart + 1] === '\n') streamStart += 2
      else if (latin[streamStart] === '\n' || latin[streamStart] === '\r') streamStart += 1

      // Prefer explicit numeric /Length if valid so binary streams containing "endstream" don't break
      let streamEnd = -1
      const lenMatch = /\/Length\s+(\d+)\b(?!\s+\d+\s+R)/.exec(dict)
      if (lenMatch) {
        const declaredLen = Number(lenMatch[1])
        const candidateEnd = streamStart + declaredLen
        if (declaredLen >= 0 && candidateEnd <= buf.length) {
          const after = latin.slice(candidateEnd, candidateEnd + 24)
          if (/^\s*endstream/.test(after)) {
            streamEnd = candidateEnd
          }
        }
      }
      if (streamEnd === -1) {
        streamEnd = latin.indexOf('endstream', streamStart)
      }
      if (streamEnd === -1) break

      const realEndObj = latin.indexOf('endobj', streamEnd + 9)
      const rawSlice = buf.subarray(streamStart, streamEnd)
      objects.set(objId, {
        id: objId,
        dict,
        rawStream: rawSlice.length <= 6 * 1024 * 1024 ? rawSlice : null
      })
      objHeaderRe.lastIndex = realEndObj !== -1 ? realEndObj + 6 : streamEnd + 9
    } else {
      const dict = latin.slice(bodyStart, nextEndObj).trim()
      objects.set(objId, { id: objId, dict, rawStream: null })
      objHeaderRe.lastIndex = nextEndObj + 6
    }
  }

  return objects
}

function extractBalancedDict(text, startIdx) {
  let depth = 0
  for (let i = startIdx; i < text.length - 1; i++) {
    if (text[i] === '<' && text[i + 1] === '<') {
      depth++
      i++
    } else if (text[i] === '>' && text[i + 1] === '>') {
      depth--
      i++
      if (depth === 0) return text.slice(startIdx, i + 1)
    }
  }
  return text.slice(startIdx)
}

function resolveFontRefsFromResources(resourcesText, objects) {
  const fontRefs = new Map()
  if (!resourcesText) return fontRefs

  const fontKeyIdx = resourcesText.indexOf('/Font')
  if (fontKeyIdx === -1) return fontRefs
  const afterFont = resourcesText.slice(fontKeyIdx + 5).trimStart()

  let fontDictStr = ''
  if (afterFont.startsWith('<<')) {
    fontDictStr = extractBalancedDict(afterFont, 0)
  } else {
    const ref = /^(\d+)\s+\d+\s+R\b/.exec(afterFont)
    if (ref) {
      fontDictStr = objects.get(Number(ref[1]))?.dict || ''
    }
  }

  const pairRe = /\/([A-Za-z0-9._+-]+)\s+(\d+)\s+\d+\s+R\b/g
  let pm
  while ((pm = pairRe.exec(fontDictStr))) {
    fontRefs.set(pm[1], Number(pm[2]))
  }
  return fontRefs
}

function resolveResourcesDict(pageDict, objects) {
  const idx = pageDict.indexOf('/Resources')
  if (idx === -1) return ''
  const after = pageDict.slice(idx + 10).trimStart()
  if (after.startsWith('<<')) return extractBalancedDict(after, 0)
  const ref = /^(\d+)\s+\d+\s+R\b/.exec(after)
  if (ref) return objects.get(Number(ref[1]))?.dict || ''
  return ''
}

function resolvePageContentIds(pageDict) {
  const idx = pageDict.indexOf('/Contents')
  if (idx === -1) return []
  const after = pageDict.slice(idx + 9).trimStart()
  if (after.startsWith('[')) {
    const end = after.indexOf(']')
    const arr = end !== -1 ? after.slice(1, end) : after
    return [...arr.matchAll(/(\d+)\s+\d+\s+R\b/g)].map((m) => Number(m[1]))
  }
  const single = /^(\d+)\s+\d+\s+R\b/.exec(after)
  return single ? [Number(single[1])] : []
}

function tokenizePdfOperators(streamText) {
  const tokens = []
  let i = 0
  const len = streamText.length
  while (i < len) {
    const ch = streamText[i]
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\0') {
      i++
      continue
    }
    if (ch === '%') {
      while (i < len && streamText[i] !== '\n' && streamText[i] !== '\r') i++
      continue
    }
    if (ch === '(') {
      let depth = 1
      let k = i + 1
      while (k < len && depth > 0) {
        if (streamText[k] === '\\') { k += 2; continue }
        if (streamText[k] === '(') depth++
        else if (streamText[k] === ')') depth--
        k++
      }
      tokens.push({ type: 'literal', value: decodePdfLiteral(streamText.slice(i + 1, k - 1)) })
      i = k
      continue
    }
    if (ch === '<' && streamText[i + 1] === '<') {
      i += 2
      continue
    }
    if (ch === '>' && streamText[i + 1] === '>') {
      i += 2
      continue
    }
    if (ch === '<') {
      const end = streamText.indexOf('>', i + 1)
      if (end === -1) break
      tokens.push({ type: 'hex', value: streamText.slice(i + 1, end) })
      i = end + 1
      continue
    }
    if (ch === '[') {
      tokens.push({ type: 'array_start' })
      i++
      continue
    }
    if (ch === ']') {
      tokens.push({ type: 'array_end' })
      i++
      continue
    }
    if (ch === '/') {
      let k = i + 1
      while (k < len && !/[\s()<>\[\]{}\/%]/.test(streamText[k])) k++
      tokens.push({ type: 'name', value: streamText.slice(i + 1, k) })
      i = k
      continue
    }
    // Number or operator word
    let k = i
    while (k < len && !/[\s()<>\[\]{}\/%]/.test(streamText[k])) k++
    const raw = streamText.slice(i, k)
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw)) {
      tokens.push({ type: 'number', value: Number(raw) })
    } else {
      tokens.push({ type: 'op', value: raw })
    }
    i = k
  }
  return tokens
}

function resolveFontWidths(fontDict, objects) {
  // Parse /FirstChar N and /Widths [...] (inline or indirect ref) when present
  const firstMatch = /\/FirstChar\s+(\d+)/.exec(fontDict)
  const firstChar = firstMatch ? Number(firstMatch[1]) : 0
  const widthsIdx = fontDict.indexOf('/Widths')
  if (widthsIdx === -1) return null
  const after = fontDict.slice(widthsIdx + 7).trimStart()
  let arrText = ''
  if (after.startsWith('[')) {
    const end = after.indexOf(']')
    arrText = end !== -1 ? after.slice(1, end) : ''
  } else {
    const ref = /^(\d+)\s+\d+\s+R\b/.exec(after)
    if (ref) {
      const target = objects.get(Number(ref[1]))?.dict || ''
      const s = target.indexOf('[')
      const e = target.lastIndexOf(']')
      if (s !== -1 && e > s) arrText = target.slice(s + 1, e)
    }
  }
  if (!arrText) return null
  const nums = arrText.trim().split(/\s+/).map(Number).filter(Number.isFinite)
  if (!nums.length) return null
  // Type3 fonts often use FontMatrix 1/1000 or 1/2048; check FontMatrix scale
  let unitScale = 0.001
  const fm = /\/FontMatrix\s*\[\s*([+-]?\d*\.?\d+)/.exec(fontDict)
  if (fm && Number(fm[1]) > 0) unitScale = Number(fm[1])
  else if (Math.max(...nums) > 1200) unitScale = 1 / 2048
  return { firstChar, widths: nums, unitScale }
}

function estimateStringWidth(str, fontSize) {
  let units = 0
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    if (ch === ' ') units += 0.28
    else if ('mMwW@%'.includes(ch)) units += 0.88
    else if ('ABCDEFGHKNOPQRSTUVXYZ&'.includes(ch)) units += 0.72
    else if ('ijltfrI1!|.,:;\'"`()[]'.includes(ch)) units += 0.30
    else units += 0.56
  }
  return units * fontSize
}

function extractSpansFromContentStream(streamText, fontCMaps, fallbackCMap, fontWidthsMap = null) {
  const tokens = tokenizePdfOperators(streamText)
  const spans = []
  let inText = false
  let currentFont = ''
  let fontSize = 12
  let tx = 0
  let ty = 0
  let lineX = 0
  let lineY = 0
  let leading = 14
  let flippedY = false
  let ctmYScale = 1
  const ctmStack = []
  let args = []
  let inArray = false
  let arrayItems = []

  const activeCMap = () => {
    if (currentFont && fontCMaps && fontCMaps.has(currentFont)) {
      return fontCMaps.get(currentFont)
    }
    return fallbackCMap
  }

  const measureHexWidth = (hexStr, decodedText) => {
    const fw = currentFont && fontWidthsMap ? fontWidthsMap.get(currentFont) : null
    if (fw) {
      const clean = String(hexStr || '').replace(/\s+/g, '')
      const step = clean.length === 2 ? 2 : (clean.length % 2 === 0 ? 2 : 0)
      if (step === 2) {
        let total = 0
        let matched = 0
        for (let i = 0; i < clean.length; i += 2) {
          const code = parseInt(clean.slice(i, i + 2), 16)
          const idx = code - fw.firstChar
          if (idx >= 0 && idx < fw.widths.length && fw.widths[idx] > 0) {
            total += fw.widths[idx] * fw.unitScale * fontSize
            matched++
          }
        }
        if (matched > 0) return total
      }
    }
    return estimateStringWidth(decodedText, fontSize)
  }

  const pushSpan = (text, x = tx, y = ty, width = null) => {
    if (!text) return
    const fs = Math.max(6, Math.min(72, Math.abs(fontSize) || 12))
    spans.push({
      x,
      y,
      text,
      fontSize: fs,
      width: typeof width === 'number' && width > 0 ? width : estimateStringWidth(text, fs),
      order: spans.length
    })
  }

  for (const tok of tokens) {
    if (tok.type === 'array_start') {
      inArray = true
      arrayItems = []
      continue
    }
    if (tok.type === 'array_end') {
      inArray = false
      args.push({ type: 'array', items: arrayItems })
      arrayItems = []
      continue
    }
    if (inArray) {
      arrayItems.push(tok)
      continue
    }
    if (tok.type !== 'op') {
      args.push(tok)
      continue
    }

    const op = tok.value
    if (op === 'q') {
      ctmStack.push(ctmYScale)
    } else if (op === 'Q') {
      if (ctmStack.length) ctmYScale = ctmStack.pop()
    } else if (op === 'cm' && args.length >= 6) {
      const d = Number(args[args.length - 3]?.value)
      if (Number.isFinite(d) && d !== 0) {
        ctmYScale *= d < 0 ? -1 : 1
        if (ctmYScale < 0) flippedY = true
      }
    } else if (op === 'BT') {
      inText = true
      tx = 0
      ty = 0
      lineX = 0
      lineY = 0
    } else if (op === 'ET') {
      inText = false
    } else if (inText) {
      if (op === 'Tf' && args.length >= 2) {
        const nameTok = args[args.length - 2]
        const sizeTok = args[args.length - 1]
        if (nameTok?.type === 'name') currentFont = nameTok.value
        if (sizeTok?.type === 'number' && sizeTok.value > 0) fontSize = sizeTok.value
      } else if (op === 'TL' && args.length >= 1) {
        const val = Number(args[args.length - 1]?.value)
        if (Number.isFinite(val)) leading = Math.abs(val) || 14
      } else if (op === 'Tm' && args.length >= 6) {
        const d = Number(args[args.length - 3]?.value)
        const e = Number(args[args.length - 2]?.value)
        const f = Number(args[args.length - 1]?.value)
        if (Number.isFinite(d) && d < 0) flippedY = true
        if (Number.isFinite(e) && Number.isFinite(f)) {
          tx = e
          ty = f
          lineX = e
          lineY = f
        }
      } else if ((op === 'Td' || op === 'TD') && args.length >= 2) {
        const dx = Number(args[args.length - 2]?.value) || 0
        const dy = Number(args[args.length - 1]?.value) || 0
        if (op === 'TD' && dy !== 0) leading = Math.abs(dy)
        lineX += dx
        lineY += dy
        tx = lineX
        ty = lineY
      } else if (op === 'T*') {
        lineY += flippedY ? leading : -leading
        tx = lineX
        ty = lineY
      } else if (op === 'Tj' || op === "'" || op === '"') {
        if (op === "'" || op === '"') {
          lineY += flippedY ? leading : -leading
          tx = lineX
          ty = lineY
        }
        const strTok = args[args.length - 1]
        if (strTok?.type === 'literal') {
          pushSpan(strTok.value, tx, ty, estimateStringWidth(strTok.value, fontSize))
        } else if (strTok?.type === 'hex') {
          const decoded = decodeHexStringWithCMap(strTok.value, activeCMap())
          pushSpan(decoded, tx, ty, measureHexWidth(strTok.value, decoded))
        }
      } else if (op === 'TJ') {
        const arrTok = args[args.length - 1]
        if (arrTok?.type === 'array') {
          let bufText = ''
          for (const item of arrTok.items) {
            if (item.type === 'literal') {
              bufText += item.value
            } else if (item.type === 'hex') {
              bufText += decodeHexStringWithCMap(item.value, activeCMap())
            } else if (item.type === 'number' && item.value < -180) {
              if (bufText && !bufText.endsWith(' ')) bufText += ' '
            }
          }
          if (bufText) pushSpan(bufText, tx, ty)
        }
      }
    }
    args = []
  }

  return { spans, flippedY }
}

function reconstructPageLines(spans, flippedY = false) {
  if (!spans.length) return ''

  // Check whether coordinates vary meaningfully; if all spans share (0, 0) (simple synthetic streams),
  // preserve emission order separated by newlines.
  const hasRealCoords = spans.some((s) => s.x !== 0 || s.y !== 0)
  if (!hasRealCoords) {
    return spans.map((s) => s.text).join('\n').replace(/[ \t]+/g, ' ').trim()
  }

  // Cluster spans into visual rows by Y coordinate
  const rows = []
  for (const span of spans) {
    const tol = Math.max(2.5, span.fontSize * 0.42)
    let matchedRow = null
    for (let r = rows.length - 1; r >= 0 && r >= rows.length - 25; r--) {
      if (Math.abs(rows[r].y - span.y) <= tol) {
        matchedRow = rows[r]
        break
      }
    }
    if (!matchedRow) {
      matchedRow = { y: span.y, fontSize: span.fontSize, items: [] }
      rows.push(matchedRow)
    }
    matchedRow.items.push(span)
  }

  // Sort rows top-to-bottom: ascending Y for flipped/top-down PDFs (Chrome/Skia),
  // descending Y for standard bottom-up PDFs (Word/LaTeX/PDFKit)
  rows.sort((a, b) => (flippedY ? a.y - b.y : b.y - a.y))

  // Check whether this page emits explicit space glyphs (e.g., Chrome/Skia PDFs);
  // when explicit spaces exist, use a slightly higher word-gap threshold so wide glyphs don't split mid-word.
  const hasExplicitSpaces = spans.some((s) => s.text === ' ' || s.text.includes(' '))

  const lines = []
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x || a.order - b.order)
    let line = ''
    let prev = null
    for (const item of row.items) {
      const txt = item.text
      if (!txt) continue
      if (!prev) {
        line += txt
        prev = item
        continue
      }
      const prevWidth = prev.width || estimateStringWidth(prev.text, prev.fontSize)
      const gap = item.x - (prev.x + prevWidth)
      const colGapThreshold = Math.max(22, prev.fontSize * 2.1)
      const wordGapThreshold = hasExplicitSpaces
        ? Math.max(4.5, prev.fontSize * 0.48)
        : Math.max(2.6, prev.fontSize * 0.30)

      if (gap >= colGapThreshold && !line.endsWith(' | ')) {
        line = `${line.trimEnd()} | ${txt.trimStart()}`
      } else if (gap >= wordGapThreshold && !line.endsWith(' ') && !txt.startsWith(' ')) {
        line += ` ${txt}`
      } else {
        line += txt
      }
      prev = item
    }
    const cleanLine = line.replace(/[ \t]{2,}/g, ' ').replace(/\s+\|\s+/g, ' | ').trim()
    if (cleanLine) lines.push(cleanLine)
  }

  return lines.join('\n')
}

export function assessExtractionQuality(text = '', { hasImages = false, isBinary = false } = {}) {
  const clean = String(text || '').trim()
  const warnings = []
  if (!clean) {
    return {
      quality: 'empty',
      isLikelyScanned: Boolean(hasImages || isBinary),
      charCount: 0,
      warnings: [hasImages ? 'Document appears to be scanned or image-based with no embedded text layer.' : 'No readable text could be extracted from this document.']
    }
  }

  const letters = (clean.match(/[A-Za-z0-9]/g) || []).length
  const printable = (clean.match(/[\x20-\x7E\n\r\t\u00A0-\u024F\u2010-\u2027\u2610]/g) || []).length
  const brokenChars = (clean.match(/[\uFFFD]/g) || []).length
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0)
  const singleCharLines = lines.filter((l) => l.trim().length === 1).length
  const singleCharRatio = lines.length > 10 ? singleCharLines / lines.length : 0

  if (isBinary && (clean.length < 40 || letters < 20)) {
    warnings.push('Very little readable text was extracted; the document may be image-heavy, scanned, or incomplete.')
    return { quality: hasImages ? 'empty' : 'partial', isLikelyScanned: Boolean(hasImages), charCount: clean.length, warnings }
  }
  if (!isBinary && letters < 3) {
    warnings.push('Provided project description contains almost no readable text.')
    return { quality: 'empty', isLikelyScanned: false, charCount: clean.length, warnings }
  }
  if (printable / clean.length < 0.78 || brokenChars / clean.length > 0.05 || singleCharRatio > 0.6) {
    warnings.push('Extracted document text appears partially garbled or fragmented; verify requirements carefully.')
    return { quality: 'garbled', isLikelyScanned: false, charCount: clean.length, warnings }
  }
  return { quality: 'good', isLikelyScanned: false, charCount: clean.length, warnings }
}

/**
 * Rich PDF document extraction with per-font ToUnicode CMaps, page tracking,
 * table row reconstruction, and quality diagnostics.
 */
export function extractPdfDocumentFromBase64(base64 = '', { maxChars = 60000 } = {}) {
  try {
    const cleaned = String(base64 || '').replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '')
    if (!cleaned) {
      return { text: '', pages: [], pageCount: 0, quality: 'empty', isLikelyScanned: false, truncated: false, charCount: 0, warnings: ['Empty PDF payload.'] }
    }
    const buf = Buffer.from(cleaned, 'base64')
    if (buf.length < 16 || !buf.subarray(0, 16).toString('latin1').includes('%PDF')) {
      return { text: '', pages: [], pageCount: 0, quality: 'empty', isLikelyScanned: false, truncated: false, charCount: 0, warnings: ['Invalid PDF header.'] }
    }

    const objects = parsePdfObjects(buf)
    const cmapByObjId = new Map()
    const fallbackCMapMap = new Map()
    const fallbackWidths = new Set()
    let hasImages = false

    // Pass 1: Parse all ToUnicode CMap streams cleanly into per-object maps
    for (const [objId, obj] of objects.entries()) {
      if (/\/Subtype\s*\/Image\b/.test(obj.dict)) hasImages = true
      if (!obj.rawStream) continue
      const text = inflatePdfStream(obj.rawStream, obj.dict)
      if (!text) continue
      if (text.includes('begincmap') || text.includes('beginbfchar') || text.includes('beginbfrange')) {
        const parsedCMap = parseToUnicodeCMap(text)
        if (parsedCMap.map.size > 0) {
          cmapByObjId.set(objId, parsedCMap)
          for (const [k, v] of parsedCMap.map.entries()) {
            if (!fallbackCMapMap.has(k)) fallbackCMapMap.set(k, v)
          }
          for (const w of parsedCMap.widths) fallbackWidths.add(w)
        }
      }
    }

    const fallbackCMap = {
      map: fallbackCMapMap,
      widths: [...fallbackWidths].sort((a, b) => b - a)
    }

    // Pass 2: Map each Font object ID to its dedicated ToUnicode CMap & glyph widths
    const cmapByFontObjId = new Map()
    const widthsByFontObjId = new Map()
    for (const [objId, obj] of objects.entries()) {
      const tuMatch = /\/ToUnicode\s+(\d+)\s+\d+\s+R\b/.exec(obj.dict)
      if (tuMatch) {
        const cmapObj = cmapByObjId.get(Number(tuMatch[1]))
        if (cmapObj) cmapByFontObjId.set(objId, cmapObj)
      }
      const fw = resolveFontWidths(obj.dict, objects)
      if (fw) widthsByFontObjId.set(objId, fw)
    }
    // Check Type0 composite fonts whose ToUnicode or descendant holds CMap
    for (const [objId, obj] of objects.entries()) {
      if (cmapByFontObjId.has(objId)) continue
      const descMatch = /\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/.exec(obj.dict)
      if (descMatch && cmapByFontObjId.has(Number(descMatch[1]))) {
        cmapByFontObjId.set(objId, cmapByFontObjId.get(Number(descMatch[1])))
      }
    }

    // Pass 3: Locate /Type /Page objects in document order
    const pageObjects = [...objects.values()].filter(
      (o) => /\/Type\s*\/Page\b(?!s)/.test(o.dict) && /\/Contents\b/.test(o.dict)
    )

    const pages = []
    if (pageObjects.length > 0) {
      for (let pIdx = 0; pIdx < pageObjects.length; pIdx++) {
        const pageObj = pageObjects[pIdx]
        const resDict = resolveResourcesDict(pageObj.dict, objects)
        const fontRefs = resolveFontRefsFromResources(resDict, objects)
        const pageFontCMaps = new Map()
        const pageFontWidths = new Map()
        for (const [fontName, fontObjId] of fontRefs.entries()) {
          if (cmapByFontObjId.has(fontObjId)) {
            pageFontCMaps.set(fontName, cmapByFontObjId.get(fontObjId))
          }
          if (widthsByFontObjId.has(fontObjId)) {
            pageFontWidths.set(fontName, widthsByFontObjId.get(fontObjId))
          }
        }

        const contentIds = resolvePageContentIds(pageObj.dict)
        const pageSpans = []
        let pageFlipped = false
        for (const cid of contentIds) {
          const cObj = objects.get(cid)
          if (!cObj?.rawStream) continue
          const streamText = inflatePdfStream(cObj.rawStream, cObj.dict)
          if (!streamText || !streamText.includes('BT')) continue
          const res = extractSpansFromContentStream(streamText, pageFontCMaps, fallbackCMap, pageFontWidths)
          if (res.flippedY) pageFlipped = true
          for (const sp of res.spans) pageSpans.push({ ...sp, order: pageSpans.length })
        }

        const pageText = reconstructPageLines(pageSpans, pageFlipped)
        pages.push({ pageNumber: pIdx + 1, text: pageText })
      }
    } else {
      // Fallback for minimal/synthetic PDFs without explicit /Type /Page dictionaries
      let pageNum = 0
      for (const obj of objects.values()) {
        if (!obj.rawStream) continue
        const streamText = inflatePdfStream(obj.rawStream, obj.dict)
        if (!streamText) continue
        if (streamText.includes('begincmap') || streamText.includes('beginbfchar') || streamText.includes('beginbfrange')) continue
        if (streamText.includes('BT') && (streamText.includes('Tj') || streamText.includes('TJ'))) {
          pageNum++
          const res = extractSpansFromContentStream(streamText, null, fallbackCMap)
          const pageText = reconstructPageLines(res.spans, res.flippedY)
          if (pageText) pages.push({ pageNumber: pageNum, text: pageText })
        }
      }
    }

    const combined = pages
      .filter((p) => p.text)
      .map((p) => (pages.length > 1 ? `[Page ${p.pageNumber}]\n${p.text}` : p.text))
      .join('\n\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()

    const assessment = assessExtractionQuality(combined, { hasImages, isBinary: true })
    const truncated = combined.length > maxChars
    const finalText = assessment.quality === 'empty' ? '' : combined.slice(0, maxChars)
    const warnings = [...assessment.warnings]
    if (truncated) {
      warnings.push(`Document exceeded ${maxChars} characters; chunked summary retrieval will be used for full coverage.`)
    }

    return {
      text: finalText,
      fullText: assessment.quality === 'empty' ? '' : combined,
      pages,
      pageCount: pages.length,
      quality: assessment.quality,
      isLikelyScanned: assessment.isLikelyScanned,
      truncated,
      charCount: combined.length,
      warnings
    }
  } catch {
    return {
      text: '',
      fullText: '',
      pages: [],
      pageCount: 0,
      quality: 'empty',
      isLikelyScanned: false,
      truncated: false,
      charCount: 0,
      warnings: ['Failed to parse PDF streams; document may be encrypted or malformed.']
    }
  }
}

/**
 * Backwards-compatible helper returning readable extracted PDF text (or '' if unreadable/scanned).
 */
export function extractPdfTextFromBase64(base64 = '') {
  const doc = extractPdfDocumentFromBase64(base64, { maxChars: 36000 })
  return doc.quality === 'good' || doc.quality === 'partial' ? doc.text : ''
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9A-Fa-f]+);/g, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)) } catch { return '' }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try { return String.fromCodePoint(parseInt(dec, 10)) } catch { return '' }
    })
}

function extractXmlTextPreservingTables(xml) {
  return decodeXmlEntities(
    String(xml || '')
      .replace(/<\/w:p>\s*<\/w:tc>/g, '</w:tc>')
      .replace(/<\/w:tc>\s*<w:tc\b[^>]*>/g, ' | ')
      .replace(/<\/w:tr>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<w:br\b[^>]*\/>/g, '\n')
      .replace(/<w:tab\b[^>]*\/>/g, ' ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n+\s*\|\s*/g, ' | ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Extract readable text from all relevant XML parts of a DOCX archive
 * (document body, headers, footers, footnotes) while preserving table cells.
 */
export function extractDocxDocumentFromBase64(base64 = '', { maxChars = 60000 } = {}) {
  try {
    const cleaned = String(base64 || '').replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '')
    if (!cleaned) return { text: '', fullText: '', quality: 'empty', truncated: false, charCount: 0, warnings: ['Empty DOCX file.'] }
    const buf = Buffer.from(cleaned, 'base64')
    const entries = []
    let offset = 0

    while (offset <= buf.length - 30) {
      if (buf.readUInt32LE(offset) !== 0x04034b50) {
        const nextSig = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), offset + 1)
        if (nextSig === -1) break
        offset = nextSig
        continue
      }
      const compression = buf.readUInt16LE(offset + 8)
      const compressedSize = buf.readUInt32LE(offset + 18)
      const nameLen = buf.readUInt16LE(offset + 26)
      const extraLen = buf.readUInt16LE(offset + 28)
      const nameStart = offset + 30
      const name = buf.subarray(nameStart, nameStart + nameLen).toString('utf8')
      const dataStart = nameStart + nameLen + extraLen

      let dataEnd = dataStart + compressedSize
      if (compressedSize === 0) {
        const nextSig = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart)
        dataEnd = nextSig !== -1 ? nextSig : buf.length
      }

      if (/^word\/(document|header\d*|footer\d*|footnotes)\.xml$/i.test(name)) {
        try {
          const slice = buf.subarray(dataStart, Math.min(buf.length, dataEnd))
          let xmlBuf = null
          if (compression === 0) xmlBuf = slice
          else if (compression === 8) xmlBuf = inflateRawSync(slice)
          if (xmlBuf) {
            const parsed = extractXmlTextPreservingTables(xmlBuf.toString('utf8'))
            if (parsed) entries.push({ name, text: parsed })
          }
        } catch {
          // Skip malformed optional XML entry
        }
      }
      offset = Math.max(offset + 4, dataEnd)
    }

    // Order headers -> main document -> footnotes -> footers
    const rank = (n) => (/header/i.test(n) ? 1 : /document/i.test(n) ? 2 : /footnotes/i.test(n) ? 3 : 4)
    entries.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
    const combined = entries.map((e) => e.text).filter(Boolean).join('\n\n').trim()
    const assessment = assessExtractionQuality(combined, { isBinary: true })
    const truncated = combined.length > maxChars
    return {
      text: combined.slice(0, maxChars),
      fullText: combined,
      quality: assessment.quality,
      truncated,
      charCount: combined.length,
      warnings: assessment.warnings
    }
  } catch {
    return { text: '', fullText: '', quality: 'empty', truncated: false, charCount: 0, warnings: ['Could not extract DOCX archive.'] }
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

const DATE_TOKEN_RE = /\b(?:\d{4}-\d{2}-\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?),?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{4})\b/gi

/**
 * Parse a flexible human-readable date string into YYYY-MM-DD:
 * supports ISO, "December 31, 2026", "Dec 31, 2026", "31 December 2026", "31/12/2026".
 */
export function parseFlexibleDate(raw = '') {
  const str = String(raw || '').trim()
  if (!str) return ''
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(str)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`

  const mdy = /\b([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/.exec(str)
  if (mdy) {
    const mm = MONTHS[mdy[1].toLowerCase()]
    const day = Number(mdy[2])
    if (mm && day >= 1 && day <= 31) return `${mdy[3]}-${mm}-${String(day).padStart(2, '0')}`
  }

  const dmy = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9}),?\s+(\d{4})\b/.exec(str)
  if (dmy) {
    const mm = MONTHS[dmy[2].toLowerCase()]
    const day = Number(dmy[1])
    if (mm && day >= 1 && day <= 31) return `${dmy[3]}-${mm}-${String(day).padStart(2, '0')}`
  }

  const slash = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(str)
  if (slash) {
    const a = Number(slash[1])
    const b = Number(slash[2])
    // Prefer DD/MM/YYYY when first part > 12; otherwise check valid range
    const [dd, mm] = a > 12 ? [a, b] : (b > 12 ? [b, a] : [a, b])
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${slash[3]}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
    }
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

  // Priority 1: Explicit labeled final/submission deadline lines
  const labeledPatterns = [
    /(?:final\s+deadline|submission\s+deadline|project\s+deadline|official\s+deadline|final\s+submission|due\s+date|submit(?:ted)?\s+by)\s*[:\-–]?\s*([^\n|]{6,70})/gi
  ]
  const labeledDates = []
  for (const re of labeledPatterns) {
    let m
    while ((m = re.exec(src))) {
      const parsed = parseFlexibleDate(m[1])
      if (parsed) labeledDates.push(parsed)
    }
  }
  if (labeledDates.length) {
    labeledDates.sort()
    return labeledDates[labeledDates.length - 1]
  }

  // Priority 2: Latest explicit calendar date mentioned across milestone table/brief
  const dateMatches = []
  let dm
  const allDatesRe = new RegExp(DATE_TOKEN_RE.source, 'gi')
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

/**
 * Extract explicit project start/release date (YYYY-MM-DD) when present in text.
 */
export function extractStartDateFromText(text = '') {
  const src = String(text || '')
  if (!src.trim()) return ''
  const re = /(?:start\s+date|release\s+date|kickoff\s+date|commencement\s+date|assigned\s+on|begins?\s+on|assignment\s+release(?:\s*&\s*kickoff)?)\s*[:\-–|]?\s*([^\n|]{6,65})/gi
  let m
  while ((m = re.exec(src))) {
    const parsed = parseFlexibleDate(m[1])
    if (parsed) return parsed
  }
  return ''
}

/**
 * Universal, domain-agnostic structured extraction of document facts.
 * Never fabricates missing fields; returns null/empty arrays + missingFields list
 * and detects internal conflicts (e.g. conflicting deadlines or rubric totals).
 */
export function extractStructuredDocumentFacts(text = '', { fileName = '', extractionQuality = 'good' } = {}) {
  const src = String(text || '').trim()
  if (!src) {
    return {
      title: '',
      courseOrContext: '',
      teamSize: null,
      officialStartDate: '',
      officialDeadline: '',
      timeZoneHint: '',
      milestones: [],
      rubricCriteria: [],
      hasRubric: false,
      totalRubricMarks: null,
      sections: [],
      deliverables: [],
      restrictions: [],
      submissionFormats: [],
      conflicts: [],
      missingFields: ['document_content', 'official_deadline', 'milestones', 'rubric'],
      extractionQuality: extractionQuality || 'empty'
    }
  }

  const rawLines = src.split(/\r?\n/)
  let currentPage = 1
  const indexedLines = []
  for (const raw of rawLines) {
    const pageMarker = /^\[Page\s+(\d+)\]$/.exec(raw.trim())
    if (pageMarker) {
      currentPage = Number(pageMarker[1])
      continue
    }
    const clean = raw.replace(/\s+/g, ' ').trim()
    if (clean) indexedLines.push({ text: clean, page: currentPage })
  }

  // 1. Title & academic/course context
  let title = ''
  let courseOrContext = ''
  for (const { text: line } of indexedLines.slice(0, 25)) {
    if (!courseOrContext) {
      const labeled = /^(?:course|subject|module|unit|department)\s*[:\-–]\s*(.+)$/i.exec(line)
      if (labeled) courseOrContext = labeled[1].trim().slice(0, 80)
      else {
        const code = /\b([A-Z]{2,5}[-\s]?\d{3,4}[A-Z]?)\b/.exec(line)
        if (code) courseOrContext = code[1].replace(/\s+/g, '')
      }
    }
    if (!title) {
      const labeled = /^(?:group\s+assignment|assignment|project(?:\s+title|\s+name)?|title|topic|case\s+study|lab(?:oratory)?\s+report|research\s+proposal)\s*[:\-–]\s*(.+)$/i.exec(line)
      if (labeled && labeled[1].trim().length >= 4) {
        title = labeled[1].trim().slice(0, 100)
      } else if (/^#{1,2}\s+(.+)/.test(line)) {
        title = line.replace(/^#{1,2}\s+/, '').trim().slice(0, 100)
      }
    }
  }
  if (!title && indexedLines.length) {
    const candidate = indexedLines.find((l) => l.text.length >= 6 && l.text.length <= 120 && !/^page\s+\d+/i.test(l.text))
    if (candidate) title = candidate.text.slice(0, 100)
  }

  // 2. Team size (detect conflicts if multiple different team sizes stated)
  const teamSizeMatches = new Set()
  const teamSizePatterns = [
    /\bteam\s+size\s*[:\-–]\s*(\d{1,2})\b/gi,
    /\bgroup\s+of\s+(\d{1,2})\b/gi,
    /\b(\d{1,2})\s*[-–]?\s*member\s+(?:team|group)\b/gi,
    /\bteams?\s+of\s+(\d{1,2})\s*(?:students|members|people)?\b/gi
  ]
  for (const re of teamSizePatterns) {
    let tm
    while ((tm = re.exec(src))) {
      const n = Number(tm[1])
      if (n >= 1 && n <= 20) teamSizeMatches.add(n)
    }
  }
  const teamSizes = [...teamSizeMatches]
  const teamSize = teamSizes.length ? teamSizes[0] : null

  // 3. Dates, timezone hint & deadline conflict detection
  const tzMatch = /\b(MYT|SGT|UTC(?:[+-]\d{1,2})?|GMT(?:[+-]\d{1,2})?|EST|EDT|PST|PDT|CST|IST|AEST|CET|BST)\b/.exec(src)
  const timeZoneHint = tzMatch ? tzMatch[1] : ''

  const explicitFinalDeadlines = []
  const finalDeadlineRe = /(?:final\s+deadline|submission\s+deadline|project\s+deadline|official\s+deadline|final\s+submission|due\s+date)\s*[:\-–]?\s*([^\n|]{6,70})/gi
  let fdm
  while ((fdm = finalDeadlineRe.exec(src))) {
    const parsed = parseFlexibleDate(fdm[1])
    if (parsed && !explicitFinalDeadlines.includes(parsed)) explicitFinalDeadlines.push(parsed)
  }

  const officialStartDate = extractStartDateFromText(src)
  const officialDeadline = explicitFinalDeadlines.length
    ? [...explicitFinalDeadlines].sort()[explicitFinalDeadlines.length - 1]
    : extractDeadlineFromText(src)

  // 4. Numbered/named sections
  const sections = []
  let activeSection = ''
  for (const item of indexedLines) {
    const secMatch = /^((?:\d+(?:\.\d+)*|[A-Z])\.?\s+[A-Z][^\n|]{3,90})$/.exec(item.text)
    const mdHeading = /^#{1,4}\s+(.{3,90})$/.exec(item.text)
    const headingText = mdHeading ? mdHeading[1].trim() : (secMatch ? secMatch[1].trim() : '')
    if (headingText && !parseFlexibleDate(headingText) && !/\bpage\s+\d+\s+of\s+\d+\b/i.test(headingText)) {
      const numMatch = /^(\d+(?:\.\d+)*|[A-Z])\.?\s+(.+)$/.exec(headingText)
      activeSection = headingText
      sections.push({
        number: numMatch ? numMatch[1] : '',
        heading: numMatch ? numMatch[2].trim() : headingText,
        fullHeading: headingText,
        page: item.page
      })
    }
    item.section = activeSection
  }

  // 5. Milestones (table rows or dated lines — also joins wrapped year lines like "Monday, December 14,\n2026")
  const milestones = []
  const seenMilestones = new Set()
  for (let idx = 0; idx < indexedLines.length; idx++) {
    const item = indexedLines[idx]
    const nextItem = indexedLines[idx + 1]
    const hasMonthDayWithoutYear = /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?,?(?!\s+20\d{2})\b/i.test(item.text)
    const nextHasYear = nextItem && nextItem.page === item.page && /\b(20\d{2})\b/.test(nextItem.text) && !parseFlexibleDate(nextItem.text)
    const combinedText = (hasMonthDayWithoutYear && nextHasYear && !parseFlexibleDate(item.text))
      ? `${item.text.replace(/(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?/i, `$1 $2, ${nextItem.text.match(/\b(20\d{2})\b/)[1]}`)}`
      : item.text

    const date = parseFlexibleDate(combinedText)
    if (!date) continue
    // Skip pure footer date ranges, top metadata summary bar, or rubric prose lines
    if (/\bpage\s+\d+\s+of\s+\d+\b/i.test(combinedText)) continue
    if (/team\s+size\s*:.*final\s+deadline\s*:/i.test(combinedText)) continue
    if (/rubric|self-check/i.test(item.section || '')) continue

    let name = ''
    let deliverable = ''
    if (combinedText.includes(' | ')) {
      const cols = combinedText.split(' | ').map((c) => c.trim()).filter(Boolean)
      const dateColIdx = cols.findIndex((c) => Boolean(parseFlexibleDate(c)))
      if (dateColIdx !== -1) {
        const dateColRaw = cols[dateColIdx]
        const dmInline = new RegExp(DATE_TOKEN_RE.source, 'gi').exec(dateColRaw)
        const afterInlineDate = dmInline ? dateColRaw.slice(dmInline.index + dmInline[0].length).replace(/^[\s,.\-–|:]+/, '').trim() : ''
        const beforeInlineDate = dmInline ? dateColRaw.slice(0, dmInline.index).replace(/\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\b/gi, '').replace(/^[\s,.\-–|:]+|[\s,.\-–|:]+$/g, '').trim() : ''
        name = [...cols.slice(0, dateColIdx), beforeInlineDate].filter(Boolean).join(' ').trim()
        deliverable = [afterInlineDate, ...cols.slice(dateColIdx + 1)].filter(Boolean).join(' — ').trim()
        if (nextHasYear || (nextItem && nextItem.page === item.page && !parseFlexibleDate(nextItem.text) && nextItem.text.includes(' | ') && !/^\d+\.\s+/.test(nextItem.text))) {
          const extraCols = nextItem.text.split(' | ').map((c) => c.trim()).filter((c) => c && !/^20\d{2}$/.test(c))
          if (extraCols.length === 1 && !name.includes(extraCols[0]) && extraCols[0].length <= 32) {
            name = `${name} ${extraCols[0]}`.trim()
          } else if (extraCols.length >= 2) {
            if (!name.includes(extraCols[0]) && extraCols[0].length <= 36) name = `${name} ${extraCols[0]}`.trim()
            deliverable = `${deliverable} ${extraCols.slice(1).join(' ')}`.trim()
          }
        }
      }
    } else {
      const dateMatch = new RegExp(DATE_TOKEN_RE.source, 'gi').exec(combinedText)
      const beforeDate = dateMatch ? combinedText.slice(0, dateMatch.index) : combinedText
      const afterDate = dateMatch ? combinedText.slice(dateMatch.index + dateMatch[0].length) : ''
      const cleanedBefore = beforeDate
        .replace(/\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\b/gi, '')
        .replace(/^[\s\-–•*|:]+|[\s,.\-–•*|:]+$/g, '')
        .trim()
      const cleanedAfter = afterDate.replace(/^[\s,.\-–•*|:]+|[\s\-–•*|:]+$/g, '').trim()
      name = cleanedBefore || cleanedAfter
      deliverable = cleanedBefore ? cleanedAfter : ''
      if (nextItem && nextItem.page === item.page && !parseFlexibleDate(nextItem.text) && nextItem.text.includes(' | ') && !/^\d+\.\s+/.test(nextItem.text)) {
        const extraCols = nextItem.text.split(' | ').map((c) => c.trim()).filter((c) => c && !/^20\d{2}$/.test(c))
        if (extraCols[0] && extraCols[0].length <= 24) name = `${name} ${extraCols[0]}`.trim()
        if (extraCols[1]) deliverable = `${deliverable} ${extraCols.slice(1).join(' ')}`.trim()
      }
    }
    name = name.replace(/[\s,.\-–|:]+$/g, '').trim()

    if (!name || name.length < 3) continue
    if (/^(?:submitted\s+by|due\s+date|final\s+deadline|start\s+date|milestone)$/i.test(name)) continue
    const key = `${date}|${name.toLowerCase().slice(0, 40)}`
    if (seenMilestones.has(key)) continue
    seenMilestones.add(key)
    milestones.push({
      name: name.slice(0, 120),
      date,
      deliverable: deliverable.slice(0, 220),
      page: item.page,
      sourceRef: item.section ? `${item.section} (p.${item.page})` : `p.${item.page}`
    })
  }
  milestones.sort((a, b) => a.date.localeCompare(b.date))

  // 6. Grading rubric criteria (only when actually present in document!)
  const rubricCriteria = []
  let inRubricZone = false
  for (let idx = 0; idx < indexedLines.length; idx++) {
    const item = indexedLines[idx]
    if (
      /\b(?:grading\s+rubric|assessment\s+criteria|marking\s+(?:scheme|rubric|criteria)|evaluation\s+criteria|rubric\s*(?:&|and)?\s*self-check|weightage|marks\s+allocation)\b/i.test(item.text) ||
      (/\b(?:criteria|criterion|component|category)\b/i.test(item.text) && /\|.*\b(?:marks?|weight(?:age)?|points?|%)\b/i.test(item.text))
    ) {
      inRubricZone = true
      continue
    }
    if (inRubricZone && /^\d+\.\s+/.test(item.text) && !/rubric|mark|assess|grad/i.test(item.text)) {
      inRubricZone = false
    }

    // Match table rows like "UI/UX Design & Frontend | 25 | Responsive across mobile..." or "Criterion (25%): ..."
    const tableCols = item.text.includes(' | ') ? item.text.split(' | ').map((c) => c.trim()).filter(Boolean) : []
    if (inRubricZone && tableCols.length >= 2) {
      if (/^criteria$/i.test(tableCols[0]) || /^marks$/i.test(tableCols[1])) continue
      const markColIdx = tableCols.findIndex((c, ci) => ci > 0 && /^\d{1,3}(?:\.\d+)?\s*(?:%|marks?|pts?|points?)?$/i.test(c))
      if (markColIdx !== -1) {
        const weight = Number(tableCols[markColIdx].match(/\d+(?:\.\d+)?/)?.[0] || 0)
        let criterion = tableCols.slice(0, markColIdx).join(' ').trim()
        let expectations = tableCols.slice(markColIdx + 1).filter((c) => c !== '☐').join(' ').trim()
        // Merge wrapped table continuation lines (common in multi-line PDF rubric cells)
        for (let la = 1; la <= 3 && idx + la < indexedLines.length; la++) {
          const next = indexedLines[idx + la]
          if (next.page !== item.page) break
          if (/\bpage\s+\d+\s+of\s+\d+\b/i.test(next.text)) break
          if (/^\d+\.\s+/.test(next.text)) break
          const nextCols = next.text.includes(' | ') ? next.text.split(' | ').map((c) => c.trim()).filter(Boolean) : [next.text]
          if (nextCols.length >= 2 && nextCols.some((c, ci) => ci > 0 && /^\d{1,3}(?:\.\d+)?\s*(?:%|marks?|pts?|points?)?$/i.test(c))) break
          if (la === 1 && nextCols.length >= 2 && nextCols[0].length <= 28 && !/[.!?]$/.test(criterion)) {
            criterion = `${criterion} ${nextCols[0]}`.trim()
            expectations = `${expectations} ${nextCols.slice(1).join(' ')}`.trim()
          } else if (la === 1 && nextCols.length === 1 && nextCols[0].length <= 20 && /&\s*$/.test(criterion)) {
            criterion = `${criterion} ${nextCols[0]}`.trim()
          } else {
            expectations = `${expectations} ${nextCols.join(' ')}`.trim()
          }
        }
        if (criterion && weight > 0) {
          rubricCriteria.push({
            criterion: criterion.slice(0, 100),
            marks: weight,
            expectations: expectations.slice(0, 360),
            page: item.page,
            sourceRef: item.section ? `${item.section} (p.${item.page})` : `p.${item.page}`
          })
          continue
        }
      }
    }

    // Match inline weighted items like "Literature Review (25%)" or "Methodology - 30 marks: ..."
    if (inRubricZone || /\b(?:marks|points|%)\b/i.test(item.text)) {
      const inlineMatch = /^[\s\-*•\d.)]*([A-Za-z][A-Za-z0-9\s/&,-]{3,70}?)\s*(?:\(|[:\-–]\s*)(\d{1,3}(?:\.\d+)?)\s*(%|marks?|pts?|points?)\)?(?:\s*[:\-–]\s*(.+))?$/i.exec(item.text)
      if (inlineMatch) {
        const criterion = inlineMatch[1].trim()
        const weight = Number(inlineMatch[2])
        const expectations = String(inlineMatch[4] || '').trim()
        if (
          criterion.length >= 3 &&
          weight > 0 &&
          weight <= 100 &&
          !/^(?:total|maximum|full|overall|rubric|grading|page)\b/i.test(criterion) &&
          !rubricCriteria.some((r) => r.criterion.toLowerCase() === criterion.toLowerCase())
        ) {
          rubricCriteria.push({
            criterion: criterion.slice(0, 100),
            marks: weight,
            expectations: expectations.slice(0, 260),
            page: item.page,
            sourceRef: item.section ? `${item.section} (p.${item.page})` : `p.${item.page}`
          })
        }
      }
    }
  }
  const hasRubric = rubricCriteria.length > 0
  const totalRubricMarks = hasRubric
    ? Math.round(rubricCriteria.reduce((sum, r) => sum + (Number(r.marks) || 0), 0) * 10) / 10
    : null

  // 7. Deliverables, functional/project requirements & mandatory instructions
  const deliverables = []
  const restrictions = []
  const submissionFormats = new Set()
  const formatKeywords = [
    ['PDF', /\bpdf\b/i],
    ['DOCX / Word', /\b(?:docx?|word\s+document)\b/i],
    ['Presentation / Slides', /\b(?:slides?|slide\s+deck|powerpoint|pptx|pitch\s+deck)\b/i],
    ['Video / Demo Recording', /\b(?:\d+[- ]?min(?:ute)?\s+(?:demo|video|walkthrough)|video\s+(?:submission|recording|demo))\b/i],
    ['Technical / Written Report', /\b(?:technical\s+report|lab(?:oratory)?\s+report|written\s+report|final\s+report|research\s+paper|case\s+study\s+report)\b/i],
    ['README / Setup Guide', /\b(?:readme\.md|setup\s+guide)\b/i],
    ['Deployed / Live Link', /\b(?:deployed\s+build|live\s+link|deployed\s+url)\b/i],
    ['Repository / Source Code', /\b(?:github|git\s+repository|source\s+code)\b/i],
    ['Contribution Log', /\bcontribution\s+log\b/i],
    ['Architecture / System Diagram', /\b(?:architecture\s+diagram|erd|system\s+diagram|circuit\s+diagram|schematic)\b/i]
  ]
  for (const [label, re] of formatKeywords) {
    if (re.test(src)) submissionFormats.add(label)
  }

  for (const item of indexedLines) {
    const clean = item.text.replace(/^[\s\-*•]+/, '').trim()
    if (clean.length < 12 || clean.length > 260) continue
    if (/\bpage\s+\d+\s+of\s+\d+\b/i.test(clean)) continue

    // Named requirement bullet "Label: Description" (universal across software, lab, research, business, video briefs)
    const labeledReq = /^([A-Z][A-Za-z0-9\s/&()-]{2,48}):\s+(.{10,})$/.exec(clean)
    const hasMandatoryCue = /\b(?:must|mandatory|required|deliverable|submit|submission|shall|include|produce|prepare|present|record|demonstrate|design|implement|analyse|analyze|evaluate|verify|test|document)\b/i.test(clean)
    if (labeledReq && !/^(?:team\s+size|start\s+date|final\s+deadline|course|subject|module|note|example)$/i.test(labeledReq[1])) {
      if (!deliverables.some((d) => d.text.toLowerCase() === clean.toLowerCase())) {
        deliverables.push({
          title: labeledReq[1].trim(),
          text: clean,
          mandatory: true,
          sectionRef: item.section || '',
          page: item.page
        })
      }
    } else if (hasMandatoryCue && !/^criteria\s*\|/i.test(clean) && !/^milestone\s*\|/i.test(clean)) {
      if (!deliverables.some((d) => d.text.toLowerCase() === clean.toLowerCase())) {
        deliverables.push({
          title: clean.slice(0, 72),
          text: clean,
          mandatory: /\b(?:must|mandatory|required|shall|deliverable|submit)\b/i.test(clean),
          sectionRef: item.section || '',
          page: item.page
        })
      }
    }

    if (/\b(?:must\s+not|do\s+not|prohibited|strictly|no\s+late|plagiarism|word\s+limit|max(?:imum)?\s+\d+|min(?:imum)?\s+\d+|citation|apa|ieee|harvard|individual\s+contribution)\b/i.test(clean)) {
      if (!restrictions.includes(clean)) restrictions.push(clean)
    }
  }

  // 8. Detect internal document conflicts
  const conflicts = []
  if (explicitFinalDeadlines.length > 1) {
    conflicts.push(`Conflicting final deadlines found in document: ${explicitFinalDeadlines.join(' vs ')}. Confirm the official submission date.`)
  }
  if (officialStartDate && officialDeadline && officialStartDate > officialDeadline) {
    conflicts.push(`Document start date (${officialStartDate}) is later than final deadline (${officialDeadline}).`)
  }
  if (teamSizes.length > 1) {
    conflicts.push(`Conflicting team sizes mentioned in document: ${teamSizes.join(' vs ')} members.`)
  }
  if (hasRubric && totalRubricMarks !== null && totalRubricMarks > 0 && Math.abs(totalRubricMarks - 100) > 0.5 && /\b100\s*(?:marks|%|points)\b/i.test(src)) {
    conflicts.push(`Rubric criteria sum to ${totalRubricMarks} instead of 100 marks; verify mark breakdown.`)
  }
  for (const ms of milestones) {
    if (officialDeadline && ms.date > officialDeadline) {
      conflicts.push(`Milestone "${ms.name}" (${ms.date}) is later than final deadline (${officialDeadline}).`)
    }
  }

  // 9. Missing fields audit (never invent them)
  const missingFields = []
  if (!officialDeadline) missingFields.push('official_deadline')
  if (!officialStartDate) missingFields.push('official_start_date')
  if (!teamSize) missingFields.push('team_size')
  if (!milestones.length) missingFields.push('milestones')
  if (!hasRubric) missingFields.push('rubric')

  return {
    title,
    courseOrContext,
    fileName: String(fileName || '').trim(),
    teamSize,
    officialStartDate,
    officialDeadline,
    timeZoneHint,
    milestones: milestones.slice(0, 20),
    rubricCriteria: rubricCriteria.slice(0, 20),
    hasRubric,
    totalRubricMarks,
    sections: sections.slice(0, 30),
    deliverables: deliverables.slice(0, 30),
    restrictions: restrictions.slice(0, 15),
    submissionFormats: [...submissionFormats],
    conflicts,
    missingFields,
    extractionQuality: extractionQuality || 'good'
  }
}

/**
 * Build a context-window-safe representation of a long document without
 * silently dropping late sections (e.g., grading rubrics at the end of a PDF).
 * Preserves headings, milestone/rubric sections, and evenly sampled body chunks.
 */
export function buildBoundedDocumentContext(fullText = '', { maxChars = 22000 } = {}) {
  const clean = String(fullText || '').trim()
  if (clean.length <= maxChars) {
    return { text: clean, wasChunked: false, omittedChars: 0 }
  }

  // Split by pages or double-newlines into structural blocks
  const blocks = clean.split(/\n{2,}/).filter(Boolean)
  const priorityScore = (blk, idx, total) => {
    let score = 0
    if (idx < 4 || idx >= total - 4) score += 3 // Intro & conclusion/rubric
    if (/\b(?:deadline|milestone|due\s+date|rubric|marking|grading|marks|deliverable|must|required|submission|format|restriction)\b/i.test(blk)) score += 5
    if (/^(?:\[Page\s+\d+\]|(?:\d+(?:\.\d+)*)\s+[A-Z]|#{1,4}\s+)/m.test(blk)) score += 2
    return score
  }

  const scored = blocks.map((blk, idx) => ({ blk, idx, score: priorityScore(blk, idx, blocks.length) }))
  const selectedIdx = new Set()
  let used = 0

  // Always select highest-priority structural/requirement/rubric blocks first
  const byPriority = [...scored].sort((a, b) => b.score - a.score || a.idx - b.idx)
  for (const item of byPriority) {
    const cost = item.blk.length + 2
    if (used + cost <= maxChars - 240) {
      selectedIdx.add(item.idx)
      used += cost
    }
  }

  const ordered = scored
    .filter((s) => selectedIdx.has(s.idx))
    .map((s) => s.blk)
  const omittedChars = Math.max(0, clean.length - used)
  const text = `${ordered.join('\n\n')}\n\n[Note: Long document condensed via section-priority chunking; ${omittedChars} lower-priority characters omitted while preserving headings, dates, deliverables, and rubric sections.]`
  return { text, wasChunked: true, omittedChars }
}
