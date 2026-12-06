function escapeHtml(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatInline(escapedText) {
  return escapedText
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
}

function isTableDivider(line) {
  return /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line)
}

function splitTableCells(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(c => formatInline(escapeHtml(c.trim())))
}

/**
 * Converts Markdown (headings, lists, inline emphasis/code, and tables)
 * into sanitized HTML safe for v-html rendering inside Ask Syncy bubbles.
 */
export function renderMarkdown(markdown) {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n')
  const out = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // Markdown table
    if (trimmed.startsWith('|') && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      const headers = splitTableCells(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitTableCells(lines[i]))
        i += 1
      }
      out.push(
        `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
      )
      continue
    }

    // Heading
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length + 2, 5)
      out.push(`<h${level} class="md-heading">${formatInline(escapeHtml(headingMatch[2]))}</h${level}>`)
      i += 1
      continue
    }

    // Bullet list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(`<li>${formatInline(escapeHtml(lines[i].trim().replace(/^[-*•]\s+/, '')))}</li>`)
        i += 1
      }
      out.push(`<ul class="md-list">${items.join('')}</ul>`)
      continue
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${formatInline(escapeHtml(lines[i].trim().replace(/^\d+\.\s+/, '')))}</li>`)
        i += 1
      }
      out.push(`<ol class="md-list">${items.join('')}</ol>`)
      continue
    }

    // Paragraph (collapse consecutive text lines)
    const para = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !(lines[i].trim().startsWith('|') && i + 1 < lines.length && isTableDivider(lines[i + 1]))
    ) {
      para.push(formatInline(escapeHtml(lines[i].trim())))
      i += 1
    }
    out.push(`<p>${para.join('<br>')}</p>`)
  }

  return out.join('')
}
