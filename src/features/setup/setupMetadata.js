/**
 * Local fallback parser for detecting a project name and course/label from a
 * brief's plain text or filename when the AI backend is unavailable.
 */
export function inferProjectMetadataFallback({ text = '', fileName = '' } = {}) {
  const rawText = String(text || '').trim()
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  let course = ''
  for (const line of lines.slice(0, 40)) {
    const labeled = /^(?:course|subject|module|unit|label|class)\s*[:\-–]\s*(.+)$/i.exec(line)
    if (labeled?.[1]) {
      course = labeled[1].trim().slice(0, 60)
      break
    }
    const codeMatch = /\b([A-Z]{2,5}[-\s]?\d{3,4}[A-Z]?)\b/.exec(line)
    if (codeMatch?.[1]) {
      course = codeMatch[1].replace(/\s+/g, '').slice(0, 60)
      break
    }
  }

  if (!course && fileName) {
    const cleanFile = String(fileName).replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ')
    const fileCode = /\b([A-Z]{2,5}\s?\d{3,4}[A-Z]?)\b/i.exec(cleanFile)
    if (fileCode?.[1]) course = fileCode[1].toUpperCase().replace(/\s+/g, '')
  }

  let projectName = ''
  for (const line of lines.slice(0, 25)) {
    const titleLabeled = /^(?:project(?:\s+name|\s+title)?|assignment(?:\s+title)?|title|topic)\s*[:\-–]\s*(.+)$/i.exec(line)
    if (titleLabeled?.[1]) {
      projectName = titleLabeled[1].trim()
      break
    }
    const mdHeading = /^#{1,3}\s+(.+)$/.exec(line)
    if (mdHeading?.[1]) {
      projectName = mdHeading[1].trim()
      break
    }
  }

  if (!projectName && lines.length) {
    const candidate = lines.find((l) => l.length >= 4 && !/^(?:course|subject|module|date|semester)\s*:/i.test(l)) || lines[0]
    projectName = candidate.replace(/^[#*\-\d.)\s]+/, '').trim()
  }

  if (!projectName && fileName) {
    projectName = String(fileName)
      .replace(/\.[^/.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  if (projectName.length > 60) {
    projectName = projectName.slice(0, 60).trim()
  }

  return {
    projectName: projectName || 'New project',
    course
  }
}
