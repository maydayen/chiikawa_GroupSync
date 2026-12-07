import { getInitials } from '../utils/getInitials.js'

export const STANDARD_SECTIONS = [
  'Introduction',
  'Problem Statement',
  'Objectives',
  'Literature Review',
  'Methodology',
  'Implementation',
  'Results and Discussion',
  'Conclusion',
  'References'
]

export function matchGoogleEditorToMember(editorName, editorEmail, members = [], aliases = {}) {
  const name = String(editorName || '').trim()
  const email = String(editorEmail || '').trim().toLowerCase()
  if (!name && !email) return 'Unknown Editor'
  if (name.toLowerCase() === 'unknown editor') return 'Unknown Editor'

  for (const [memberName, mapped] of Object.entries(aliases || {})) {
    const clean = String(mapped || '').trim().toLowerCase()
    if (clean && (clean === email || clean === name.toLowerCase())) {
      const found = members.find(m => m.name === memberName)
      if (found) return found.name
    }
  }

  for (const m of members) {
    const mName = String(m.name || '').trim().toLowerCase()
    const mEmail = String(m.email || '').trim().toLowerCase()
    if (mEmail && email && mEmail === email) return m.name
    if (mName && mName !== 'you' && (name.toLowerCase() === mName || name.toLowerCase().includes(mName))) {
      return m.name
    }
  }

  return name || email || 'Unknown Editor'
}

export function detectSections(docText = '', customSections = []) {
  const allSections = [...new Set([...STANDARD_SECTIONS, ...(customSections || []).map(s => String(s || '').trim()).filter(Boolean)])]
  const lines = String(docText || '').split(/\r?\n/)
  const found = new Map()
  let currentSection = 'Section not identified'

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    const headingText = line.replace(/^#+\s*/, '').trim()
    const matched = allSections.find(sec => headingText.toLowerCase() === sec.toLowerCase() || headingText.toLowerCase().startsWith(sec.toLowerCase() + ':'))
    if (matched) {
      currentSection = matched
      if (!found.has(currentSection)) found.set(currentSection, [])
    } else {
      if (!found.has(currentSection)) found.set(currentSection, [])
      found.get(currentSection).push(line)
    }
  }

  return [...found.entries()].map(([sectionName, paragraphs]) => ({
    sectionName,
    paragraphCount: paragraphs.length,
    preview: paragraphs[0] || ''
  }))
}

export function diffSnapshots(prevText = '', nextText = '', customSections = []) {
  const prevLines = String(prevText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const nextLines = String(nextText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const allSections = [...new Set([...STANDARD_SECTIONS, ...(customSections || [])])]

  const inferSection = (line, fallback = 'Section not identified') => {
    const clean = line.replace(/^#+\s*/, '').trim().toLowerCase()
    const match = allSections.find(s => clean === s.toLowerCase() || clean.startsWith(s.toLowerCase() + ':'))
    return match || fallback
  }

  const prevSet = new Set(prevLines)
  const nextSet = new Set(nextLines)
  const changes = []

  const removed = prevLines.filter(l => !nextSet.has(l))
  const added = nextLines.filter(l => !prevSet.has(l))

  const pairCount = Math.min(removed.length, added.length)
  let currentSection = 'Section not identified'

  for (const line of nextLines) {
    const sec = inferSection(line, '')
    if (sec) currentSection = sec
  }

  for (let i = 0; i < pairCount; i++) {
    const sec = inferSection(added[i], inferSection(removed[i], currentSection))
    changes.push({
      type: 'modified',
      previousContent: removed[i],
      updatedContent: added[i],
      sectionName: sec,
      isHeading: /^#+\s/.test(added[i]) || /^#+\s/.test(removed[i]),
      isTable: added[i].startsWith('[Table') || removed[i].startsWith('[Table')
    })
  }

  for (let i = pairCount; i < added.length; i++) {
    const sec = inferSection(added[i], currentSection)
    changes.push({
      type: 'added',
      previousContent: '',
      updatedContent: added[i],
      sectionName: sec,
      isHeading: /^#+\s/.test(added[i]),
      isTable: added[i].startsWith('[Table')
    })
  }

  for (let i = pairCount; i < removed.length; i++) {
    const sec = inferSection(removed[i], currentSection)
    changes.push({
      type: 'deleted',
      previousContent: removed[i],
      updatedContent: '',
      sectionName: sec,
      isHeading: /^#+\s/.test(removed[i]),
      isTable: removed[i].startsWith('[Table')
    })
  }

  return {
    changes,
    counts: {
      added: changes.filter(c => c.type === 'added').length,
      deleted: changes.filter(c => c.type === 'deleted').length,
      modified: changes.filter(c => c.type === 'modified').length
    }
  }
}

export function aggregateSectionContributions(revisions = [], members = [], aliases = {}) {
  const map = new Map()

  for (const rev of revisions) {
    const section = rev.sectionName || 'Section not identified'
    const contributor = matchGoogleEditorToMember(rev.editorName, rev.editorEmail, members, aliases)
    if (!map.has(section)) {
      map.set(section, {
        sectionName: section,
        contributors: [],
        contributorSet: new Set(),
        activities: new Set(),
        revisionCount: 0,
        lastActivityAt: ''
      })
    }
    const entry = map.get(section)
    if (!entry.contributorSet.has(contributor)) {
      entry.contributorSet.add(contributor)
      entry.contributors.push({
        memberName: contributor,
        activity: rev.changeType || 'modified',
        lastActivityAt: rev.modifiedAt
      })
    }
    entry.activities.add(rev.changeType || 'modified')
    entry.revisionCount += 1
    if (!entry.lastActivityAt || rev.modifiedAt > entry.lastActivityAt) {
      entry.lastActivityAt = rev.modifiedAt
    }
  }

  return [...map.values()].map(s => ({
    sectionName: s.sectionName,
    contributors: s.contributors,
    activities: [...s.activities],
    revisionCount: s.revisionCount,
    lastActivityAt: s.lastActivityAt
  }))
}

export function buildDocsMemberStats(members = [], documents = [], revisions = [], sectionContributions = [], tasks = [], aliases = {}) {
  const map = new Map()
  const ensure = (name, defaults = {}) => {
    if (!map.has(name)) {
      map.set(name, {
        memberName: name,
        initials: defaults.initials || getInitials(name),
        color: defaults.color || '#64748b',
        googleAccount: aliases?.[name] || defaults.email || '',
        docsEditedSet: new Set(),
        revisionCount: 0,
        sectionsSet: new Set(),
        lastActivityAt: '',
        assignedWritingTasks: 0,
        completedWritingTasks: 0
      })
    }
    return map.get(name)
  }

  for (const m of members) ensure(m.name, m)

  for (const rev of revisions) {
    const member = matchGoogleEditorToMember(rev.editorName, rev.editorEmail, members, aliases)
    const row = ensure(member)
    if (!row.googleAccount && rev.editorEmail) row.googleAccount = rev.editorEmail
    row.revisionCount += 1
    if (rev.documentId) row.docsEditedSet.add(rev.documentId)
    if (rev.sectionName && rev.sectionName !== 'Section not identified') row.sectionsSet.add(rev.sectionName)
    if (rev.modifiedAt && (!row.lastActivityAt || rev.modifiedAt > row.lastActivityAt)) row.lastActivityAt = rev.modifiedAt
  }

  for (const t of tasks) {
    if (!t.owner) continue
    const lower = String(t.title || '').toLowerCase()
    if (/\b(write|report|review|literature|proposal|doc|outline|rubric|draft)\b/.test(lower)) {
      const row = ensure(t.owner)
      row.assignedWritingTasks += 1
      if (t.status === 'Done') row.completedWritingTasks += 1
    }
  }

  return [...map.values()].map(r => ({
    memberName: r.memberName,
    initials: r.initials,
    color: r.color,
    googleAccount: r.googleAccount || 'Not linked',
    documentsEdited: r.docsEditedSet.size,
    revisionCount: r.revisionCount,
    sectionsContributed: [...r.sectionsSet],
    lastActivityAt: r.lastActivityAt,
    assignedWritingTasks: r.assignedWritingTasks,
    completedWritingTasks: r.completedWritingTasks
  }))
}

export function linkDocsToTasks(tasks = [], documents = [], revisions = [], manualLinks = {}) {
  return tasks.map(task => {
    const manual = manualLinks?.[task.id] || {}
    const titleLower = String(task.title || '').toLowerCase()

    const matchedDocs = documents.filter(doc => {
      if (manual.documentId && doc.documentId === manual.documentId) return true
      const docWords = String(doc.title || '').toLowerCase().split(/\s+/).filter(w => w.length > 3)
      return docWords.some(w => titleLower.includes(w))
    })

    const sectionMatch = manual.sectionName ||
      STANDARD_SECTIONS.find(s => titleLower.includes(s.toLowerCase())) || ''

    const matchedRevisions = revisions.filter(r => {
      const docOk = !matchedDocs.length || matchedDocs.some(d => d.documentId === r.documentId)
      const secOk = !sectionMatch || r.sectionName === sectionMatch
      return docOk && (secOk || r.editorName === task.owner)
    })

    const hasEvidence = matchedDocs.length > 0 || matchedRevisions.length > 0 || Boolean(manual.documentId)

    return {
      taskId: task.id,
      task,
      hasEvidence,
      documentTitle: matchedDocs[0]?.title || '',
      documentId: manual.documentId || matchedDocs[0]?.documentId || '',
      sectionName: sectionMatch,
      revisions: matchedRevisions,
      lastEditingActivity: matchedRevisions[0]?.modifiedAt || '',
      verified: Boolean(manual.verified)
    }
  })
}

export function computeGdocsCompletionPercent({ documents = [], uploadedLinks = [], sectionContributions = [], taskLinks = [], totalStandardSections = STANDARD_SECTIONS.length } = {}) {
  if (!documents.length && !uploadedLinks.length) return 0

  const changedSections = sectionContributions.filter(s => s.sectionName && s.sectionName !== 'Section not identified').length
  const sectionScore = Math.min(100, (changedSections / Math.max(1, totalStandardSections)) * 100)

  const writingLinks = taskLinks.filter(l =>
    l.hasEvidence || /\b(write|report|review|literature|proposal|doc|outline|rubric|draft)\b/i.test(l.task?.title || '')
  )
  const taskScores = writingLinks.map(l => {
    const st = l.task?.status
    if (st === 'Done') return 100
    if (st === 'Review') return 75
    if (st === 'In progress') return 45
    return l.hasEvidence ? 20 : 0
  })
  const taskAvg = taskScores.length ? taskScores.reduce((a, b) => a + b, 0) / taskScores.length : null

  if (documents.length && taskAvg !== null) return Math.round(sectionScore * 0.5 + taskAvg * 0.5)
  if (documents.length) return Math.round(sectionScore)
  if (taskAvg !== null) return Math.max(10, Math.round(taskAvg))
  return uploadedLinks.length ? 10 : 0
}
