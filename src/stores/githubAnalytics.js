import { todayKey } from '../utils/dateTime.js'
import { getInitials } from '../utils/getInitials.js'
/**
 * Pure GitHub contribution aggregation, member matching, and task-linking helpers.
 * Never fabricates activity; operates strictly on provided commits, files, PRs, reviews, and tasks.
 */

export function taskCodeFor(task, index = 0) {
  if (task?.code) return String(task.code).toUpperCase()
  const num = Number(task?.id)
  if (Number.isFinite(num) && num > 0 && num < 10000) {
    return `SK-${100 + num}`
  }
  return `SK-${101 + index}`
}

export function extractTaskCodes(text) {
  const matches = String(text || '').match(/\bSK[-_]?(\d+)\b/gi) || []
  return [...new Set(matches.map(m => {
    const digits = m.match(/\d+/)?.[0] || ''
    return `SK-${digits}`
  }))]
}

export function extractModuleName(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '')
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length <= 1) return 'root'
  if (parts[0] === 'src' && parts.length >= 3) {
    return `${parts[0]}/${parts[1]}`
  }
  return parts[0]
}

export function isNonCodingTask(task) {
  const title = String(task?.title || '').toLowerCase()
  const tagText = Array.isArray(task?.tags) ? task.tags.map(t => String(t?.label || '').toLowerCase()).join(' ') : ''
  const combined = `${title} ${tagText}`
  return /\b(doc|docs|documentation|report|rubric|research|survey|design|wireframe|presentation|slides|meeting|test|testing|qa|review|proposal|budget)\b/.test(combined)
}

export function matchGithubUserToMember(username, authorName, members = [], aliases = {}) {
  const login = String(username || '').trim().toLowerCase()
  const author = String(authorName || '').trim().toLowerCase()

  // 1. Explicit project mapping: { [memberName]: githubUsername }
  for (const [memberName, mappedLogin] of Object.entries(aliases || {})) {
    const cleanMapped = String(mappedLogin || '').trim().toLowerCase()
    if (cleanMapped && (cleanMapped === login || cleanMapped === author)) {
      const found = members.find(m => m.name === memberName)
      if (found) return found.name
    }
  }

  // 2. Direct member metadata or exact name/initials match
  for (const m of members) {
    const mLogin = String(m.githubUsername || '').trim().toLowerCase()
    const mName = String(m.name || '').trim().toLowerCase()
    if (mLogin && (mLogin === login || mLogin === author)) return m.name
    if (mName && mName !== 'you' && (login === mName || author === mName || author.startsWith(`${mName} `) || login.includes(mName))) {
      return m.name
    }
  }

  return username || authorName || 'External contributor'
}

export function aggregateFileContributions(commits = [], fileChanges = [], members = [], aliases = {}) {
  const commitMap = new Map(commits.map(c => [c.sha, c]))
  const fileMap = new Map()

  const ensureFile = (filePath) => {
    if (!fileMap.has(filePath)) {
      fileMap.set(filePath, {
        filePath,
        module: extractModuleName(filePath),
        contributors: [],
        contributorSet: new Set(),
        latestDate: '',
        latestContributor: '',
        latestChangeType: 'modified',
        totalAdditions: 0,
        totalDeletions: 0,
        commitCount: 0,
        history: []
      })
    }
    return fileMap.get(filePath)
  }

  const sources = fileChanges.length
    ? fileChanges
    : commits.flatMap(c => (c.files || []).map(fp => ({
        commitSha: c.sha,
        filePath: fp,
        changeType: 'modified',
        additions: 0,
        deletions: 0,
        authorUsername: c.authorUsername,
        authorName: c.author,
        date: c.date
      })))

  for (const fc of sources) {
    const commit = commitMap.get(fc.commitSha)
    const date = fc.date || commit?.date || ''
    const username = fc.authorUsername || commit?.authorUsername || ''
    const authorName = fc.authorName || commit?.author || username || 'Unknown'
    const memberName = matchGithubUserToMember(username, authorName, members, aliases)

    const entry = ensureFile(fc.filePath)
    if (!entry.contributorSet.has(memberName)) {
      entry.contributorSet.add(memberName)
      entry.contributors.push({
        memberName,
        githubUsername: username || authorName
      })
    }
    entry.commitCount += 1
    entry.totalAdditions += Number(fc.additions || 0)
    entry.totalDeletions += Number(fc.deletions || 0)
    entry.history.push({
      commitSha: fc.commitSha,
      message: commit?.message || '',
      memberName,
      githubUsername: username || authorName,
      changeType: fc.changeType || 'modified',
      additions: Number(fc.additions || 0),
      deletions: Number(fc.deletions || 0),
      date,
      url: commit?.url || ''
    })

    if (!entry.latestDate || date > entry.latestDate) {
      entry.latestDate = date
      entry.latestContributor = memberName
      entry.latestChangeType = fc.changeType || 'modified'
    }
  }

  return [...fileMap.values()]
    .map(item => {
      item.history.sort((a, b) => b.date.localeCompare(a.date))
      return {
        filePath: item.filePath,
        module: item.module,
        contributors: item.contributors,
        latestDate: item.latestDate,
        latestContributor: item.latestContributor,
        latestChangeType: item.latestChangeType,
        totalAdditions: item.totalAdditions,
        totalDeletions: item.totalDeletions,
        commitCount: item.commitCount,
        history: item.history
      }
    })
    .sort((a, b) => b.latestDate.localeCompare(a.latestDate))
}

export function aggregateModuleContributions(fileRecords = []) {
  const map = new Map()
  for (const file of fileRecords) {
    if (!map.has(file.module)) {
      map.set(file.module, {
        module: file.module,
        filesCount: 0,
        commitCount: 0,
        contributors: new Map(),
        latestDate: ''
      })
    }
    const mod = map.get(file.module)
    mod.filesCount += 1
    mod.commitCount += file.commitCount
    if (!mod.latestDate || file.latestDate > mod.latestDate) mod.latestDate = file.latestDate
    for (const c of file.contributors) {
      mod.contributors.set(c.memberName, (mod.contributors.get(c.memberName) || 0) + 1)
    }
  }
  return [...map.values()].map(m => ({
    module: m.module,
    filesCount: m.filesCount,
    commitCount: m.commitCount,
    latestDate: m.latestDate,
    contributors: [...m.contributors.entries()].map(([memberName, filesTouched]) => ({ memberName, filesTouched }))
  })).sort((a, b) => b.commitCount - a.commitCount)
}

export function buildMemberStats(members = [], commits = [], fileRecords = [], pullRequests = [], reviews = [], tasks = [], aliases = {}, contributors = []) {
  const statsMap = new Map()

  const ensureMember = (memberName, defaults = {}) => {
    if (!statsMap.has(memberName)) {
      statsMap.set(memberName, {
        memberName,
        initials: defaults.initials || getInitials(memberName),
        color: defaults.color || '#64748b',
        githubUsername: aliases?.[memberName] || defaults.githubUsername || '',
        commits: 0,
        additions: 0,
        deletions: 0,
        pullRequests: 0,
        mergedPullRequests: 0,
        reviews: 0,
        filesModified: 0,
        modules: new Set(),
        lastActive: '',
        assignedTasks: 0,
        completedTasks: 0,
        overdueTasks: 0,
        nonCodingTasks: 0
      })
    }
    return statsMap.get(memberName)
  }

  for (const m of members) {
    ensureMember(m.name, m)
  }

  for (const c of commits) {
    const memberName = matchGithubUserToMember(c.authorUsername, c.author, members, aliases)
    const row = ensureMember(memberName)
    if (!row.githubUsername && c.authorUsername) row.githubUsername = c.authorUsername
    row.commits += 1
    row.additions += Number(c.additions || 0)
    row.deletions += Number(c.deletions || 0)
    if (c.date && (!row.lastActive || c.date > row.lastActive)) row.lastActive = c.date
  }

  for (const f of fileRecords) {
    for (const c of f.contributors) {
      const row = ensureMember(c.memberName)
      if (!row.githubUsername && c.githubUsername) row.githubUsername = c.githubUsername
      row.filesModified += 1
      row.modules.add(f.module)
    }
  }

  for (const pr of pullRequests) {
    const memberName = matchGithubUserToMember(pr.creator, pr.creator, members, aliases)
    const row = ensureMember(memberName)
    if (!row.githubUsername && pr.creator) row.githubUsername = pr.creator
    row.pullRequests += 1
    if (pr.status === 'Merged') row.mergedPullRequests += 1
    const dt = pr.updatedAt || pr.createdAt || ''
    if (dt && (!row.lastActive || dt > row.lastActive)) row.lastActive = dt
  }

  for (const r of reviews) {
    const memberName = matchGithubUserToMember(r.reviewer, r.reviewer, members, aliases)
    const row = ensureMember(memberName)
    if (!row.githubUsername && r.reviewer) row.githubUsername = r.reviewer
    row.reviews += 1
    if (r.submittedAt && (!row.lastActive || r.submittedAt > row.lastActive)) row.lastActive = r.submittedAt
  }

  const contributorCommitsByMember = new Map()
  for (const contrib of contributors) {
    const login = String(contrib?.username || '').trim()
    const display = String(contrib?.memberName || login).trim()
    if (!login && !display) continue
    const memberName = matchGithubUserToMember(login, display, members, aliases)
    const row = ensureMember(memberName)
    if (!row.githubUsername && login) row.githubUsername = login
    const prev = contributorCommitsByMember.get(memberName) || 0
    contributorCommitsByMember.set(memberName, prev + Number(contrib?.contributions || 0))
  }

  for (const [memberName, contribTotal] of contributorCommitsByMember.entries()) {
    const row = ensureMember(memberName)
    if (contribTotal > row.commits) {
      row.commits = contribTotal
    }
  }

  for (const t of tasks) {
    if (!t.owner) continue
    const row = ensureMember(t.owner)
    row.assignedTasks += 1
    if (t.status === 'Done') row.completedTasks += 1
    if (isNonCodingTask(t)) row.nonCodingTasks += 1
  }

  return [...statsMap.values()].map(row => ({
    ...row,
    modules: [...row.modules]
  }))
}

export function linkGithubToTasks(tasks = [], commits = [], pullRequests = [], manualLinks = {}) {
  return tasks.map((task, idx) => {
    const code = taskCodeFor(task, idx)
    const manual = manualLinks?.[task.id] || {}
    const manualCommits = new Set(manual.commitShas || [])
    const manualPrs = new Set((manual.prNumbers || []).map(Number))
    const manualBranches = new Set((manual.branches || []).map(b => b.toLowerCase()))

    const matchedCommits = commits.filter(c => {
      if (manualCommits.has(c.sha)) return true
      const msgCodes = extractTaskCodes(c.message)
      const branchCodes = extractTaskCodes(c.branch)
      if (msgCodes.includes(code) || branchCodes.includes(code)) return true
      if (c.branch && manualBranches.has(c.branch.toLowerCase())) return true
      return false
    })

    const matchedPrs = pullRequests.filter(pr => {
      if (manualPrs.has(Number(pr.number))) return true
      const prCodes = [
        ...extractTaskCodes(pr.title),
        ...extractTaskCodes(pr.description),
        ...extractTaskCodes(pr.sourceBranch)
      ]
      if (prCodes.includes(code)) return true
      if (pr.sourceBranch && manualBranches.has(pr.sourceBranch.toLowerCase())) return true
      return false
    })

    const branches = [...new Set([
      ...matchedCommits.map(c => c.branch).filter(Boolean),
      ...matchedPrs.map(pr => pr.sourceBranch).filter(Boolean),
      ...(manual.branches || [])
    ])]

    const filesModified = [...new Set([
      ...matchedCommits.flatMap(c => c.files || []),
      ...matchedPrs.flatMap(pr => pr.filePaths || [])
    ])]

    const activityDates = [
      ...matchedCommits.map(c => c.date).filter(Boolean),
      ...matchedPrs.map(pr => pr.updatedAt || pr.createdAt).filter(Boolean)
    ].sort((a, b) => b.localeCompare(a))

    const hasEvidence = matchedCommits.length > 0 || matchedPrs.length > 0 || branches.length > 0

    return {
      taskId: task.id,
      taskCode: code,
      task,
      hasEvidence,
      branches,
      commits: matchedCommits,
      pullRequests: matchedPrs,
      filesModified,
      latestPrStatus: matchedPrs[0]?.status || '',
      lastActivityAt: activityDates[0] || '',
      isManual: Boolean(manualCommits.size || manualPrs.size || manualBranches.size)
    }
  })
}

export function buildTimelineSeries(commits = [], pullRequests = [], reviews = []) {
  const byDay = new Map()
  const add = (isoDate, field) => {
    const day = String(isoDate || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return
    if (!byDay.has(day)) {
      byDay.set(day, { date: day, commits: 0, pullRequests: 0, reviews: 0, total: 0 })
    }
    const row = byDay.get(day)
    row[field] += 1
    row.total += 1
  }

  for (const c of commits) add(c.date, 'commits')
  for (const pr of pullRequests) add(pr.createdAt, 'pullRequests')
  for (const r of reviews) add(r.submittedAt, 'reviews')

  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date))
}

export function buildActivityFeed(commits = [], pullRequests = [], reviews = [], members = [], aliases = {}) {
  const events = []

  for (const c of commits) {
    const memberName = matchGithubUserToMember(c.authorUsername, c.author, members, aliases)
    events.push({
      id: `commit-${c.sha}`,
      type: 'commit',
      actor: memberName,
      githubUsername: c.authorUsername || c.author,
      title: c.message.split('\n')[0],
      detail: `${c.filesChanged} files · +${c.additions} / -${c.deletions}`,
      branch: c.branch,
      date: c.date,
      url: c.url,
      raw: c
    })
  }

  for (const pr of pullRequests) {
    const memberName = matchGithubUserToMember(pr.creator, pr.creator, members, aliases)
    events.push({
      id: `pr-${pr.number}`,
      type: 'pull_request',
      actor: memberName,
      githubUsername: pr.creator,
      title: `PR #${pr.number}: ${pr.title}`,
      detail: `${pr.sourceBranch} → ${pr.targetBranch} · ${pr.status}`,
      status: pr.status,
      date: pr.updatedAt || pr.createdAt,
      url: pr.url,
      raw: pr
    })
  }

  for (const r of reviews) {
    const memberName = matchGithubUserToMember(r.reviewer, r.reviewer, members, aliases)
    events.push({
      id: `review-${r.id}`,
      type: 'review',
      actor: memberName,
      githubUsername: r.reviewer,
      title: `Reviewed PR #${r.prNumber} (${r.state.replace('_', ' ').toLowerCase()})`,
      detail: r.body || 'Submitted code review',
      date: r.submittedAt,
      url: '',
      raw: r
    })
  }

  return events.sort((a, b) => String(b.date).localeCompare(String(a.date)))
}

export function detectWorkloadImbalances(memberStats = [], tasks = [], taskLinks = [], today = todayKey()) {
  const suggestions = []
  const linkByTaskId = new Map(taskLinks.map(l => [l.taskId, l]))

  // 1. Outstanding task imbalance check
  const openByMember = memberStats.map(m => ({
    name: m.memberName,
    open: tasks.filter(t => t.owner === m.name && t.status !== 'Done').length,
    nonCoding: m.nonCodingTasks,
    reviews: m.reviews,
    commits: m.commits
  }))
  const sortedOpen = [...openByMember].sort((a, b) => b.open - a.open)
  if (sortedOpen.length >= 2 && sortedOpen[0].open - sortedOpen[sortedOpen.length - 1].open >= 2) {
    suggestions.push({
      kind: 'imbalance',
      title: `${sortedOpen[0].name} has ${sortedOpen[0].open} open tasks while ${sortedOpen[sortedOpen.length - 1].name} has ${sortedOpen[sortedOpen.length - 1].open}`,
      detail: 'Suggested check: review task deadlines and complexity across members—remember that non-coding work and code reviews also carry significant effort.'
    })
  }

  // 2. Overdue tasks with little linked development activity (checked carefully against non-coding tasks)
  for (const t of tasks) {
    if (t.status === 'Done' || !t.due || t.due >= today) continue
    const link = linkByTaskId.get(t.id)
    if (!link?.hasEvidence && !isNonCodingTask(t)) {
      suggestions.push({
        kind: 'attention',
        title: `${link?.taskCode || 'Task'} "${t.title}" is past due with no linked GitHub activity`,
        detail: `Assigned to ${t.owner} (due ${t.due}). Suggested next step: check whether work is happening on an unlinked branch or needs support.`
      })
    }
  }

  // 3. Recognize non-coding or review contributions explicitly
  const reviewTop = [...memberStats].sort((a, b) => b.reviews - a.reviews)[0]
  if (reviewTop && reviewTop.reviews > 0) {
    suggestions.push({
      kind: 'contribution',
      title: `${reviewTop.memberName} leads code review activity (${reviewTop.reviews} reviews)`,
      detail: 'Code reviews help unblock pull requests and maintain quality, even when commit counts are lower.'
    })
  }

  const nonCodingHeavy = memberStats.find(m => m.nonCodingTasks > 0 && m.commits === 0)
  if (nonCodingHeavy) {
    suggestions.push({
      kind: 'contribution',
      title: `${nonCodingHeavy.memberName} is focusing on non-coding contributions (${nonCodingHeavy.nonCodingTasks} research/docs/testing tasks)`,
      detail: 'Lower commit count reflects non-code responsibilities rather than inactivity.'
    })
  }

  return suggestions.slice(0, 4)
}

export function computeGithubCompletionPercent({ repository, uploadedLinks = [], commits = [], pullRequests = [], taskLinks = [] } = {}) {
  if (!repository && !uploadedLinks.length) return 0

  const prScores = pullRequests.map(pr => {
    if (pr.status === 'Merged') return 100
    if (pr.status === 'Approved') return 80
    if (pr.status === 'Under Review') return 60
    if (pr.status === 'Open') return 30
    return 0
  })
  const prAvg = prScores.length ? prScores.reduce((a, b) => a + b, 0) / prScores.length : null

  const codingLinks = taskLinks.filter(l => l.hasEvidence || !isNonCodingTask(l.task))
  const taskScores = codingLinks.map(l => {
    const st = l.task?.status
    if (st === 'Done') return 100
    if (st === 'Review') return 75
    if (st === 'In progress') return 45
    return l.hasEvidence ? 20 : 0
  })
  const taskAvg = taskScores.length ? taskScores.reduce((a, b) => a + b, 0) / taskScores.length : null

  if (prAvg !== null && taskAvg !== null) return Math.round(prAvg * 0.5 + taskAvg * 0.5)
  if (prAvg !== null) return Math.round(prAvg)
  if (taskAvg !== null) return Math.max(uploadedLinks.length && !repository ? 10 : 0, Math.round(taskAvg))
  if (commits.length) return Math.min(100, commits.length * 10)
  return uploadedLinks.length ? 10 : 0
}

const COMMIT_THEME_RULES = [
  { label: 'AI & analysis features', re: /\b(ai|ilmu|gemini|rag|syncy|prompt|assistant|analysis|report)\b/i },
  { label: 'backend & API logic', re: /\b(api|server|endpoint|route|backend|webhook|oauth|auth|login|session|token)\b/i },
  { label: 'UI & layout updates', re: /\b(ui|page|view|css|style|layout|design|component|chart|card|dashboard|theme)\b/i },
  { label: 'database & state management', re: /\b(db|sql|supabase|migration|schema|store|state|pinia)\b/i },
  { label: 'automated tests', re: /\b(test|spec|assert|coverage)\b/i },
  { label: 'bug fixes', re: /\b(fix|bug|debug|resolve|patch|hotfix|error)\b/i },
  { label: 'documentation', re: /\b(doc|readme|guide|comment|markdown)\b/i },
  { label: 'build & deployment config', re: /\b(deploy|railway|netlify|env|config|build|package)\b/i }
]

function cleanCommitHeadline(message) {
  const firstLine = String(message || '').split(/\r?\n/)[0].trim()
  if (!firstLine) return ''
  return firstLine
    .replace(/^\[?[A-Z]{1,5}-\d+\]?\s*[:\-]\s*/i, '')
    .replace(/^(feat|fix|chore|docs|style|refactor|test|build|ci)(\([^)]*\))?:\s*/i, '')
    .trim()
}

function joinNaturalList(items) {
  if (!items.length) return ''
  if (items.length === 1) return items[0]
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`
}

function summarizeMemberCommits({ totalCommits, modules = [], commitMessages = [] }) {
  const countLabel = `${totalCommits} ${totalCommits === 1 ? 'commit' : 'commits'}`
  const modNames = modules.map(m => m.module).filter(Boolean)
  const modPhrase = modNames.length ? ` across ${joinNaturalList(modNames)}` : ''

  const nonMerge = commitMessages.filter(m => !/^Merge\b/i.test(m))
  const source = nonMerge.length ? nonMerge : commitMessages

  if (!source.length) {
    return totalCommits > 0
      ? `Contributed ${countLabel}${modPhrase} in earlier repository history.`
      : ''
  }

  const themeCounts = new Map()
  for (const msg of source) {
    for (const rule of COMMIT_THEME_RULES) {
      if (rule.re.test(msg)) {
        themeCounts.set(rule.label, (themeCounts.get(rule.label) || 0) + 1)
      }
    }
  }
  const topThemes = [...themeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([label]) => label)

  const seen = new Set()
  const highlights = []
  for (const raw of source) {
    const cleaned = cleanCommitHeadline(raw)
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const clipped = cleaned.length > 52 ? `${cleaned.slice(0, 49).trim()}…` : cleaned
    highlights.push(`"${clipped}"`)
    if (highlights.length >= 2) break
  }

  if (topThemes.length && highlights.length) {
    return `Made ${countLabel}${modPhrase}, focusing on ${joinNaturalList(topThemes)} (e.g. ${joinNaturalList(highlights)}).`
  }
  if (topThemes.length) {
    return `Made ${countLabel}${modPhrase}, focusing on ${joinNaturalList(topThemes)}.`
  }
  if (highlights.length) {
    return `Made ${countLabel}${modPhrase}, including ${joinNaturalList(highlights)}.`
  }
  return `Made ${countLabel}${modPhrase}.`
}

/**
 * Summarises which person worked on what modules and commit changes
 * strictly from GitHub commit activity.
 */
export function buildMemberWorkSummary({
  memberStats = [],
  moduleRecords = [],
  commits = [],
  members = [],
  aliases = {}
} = {}) {
  const active = memberStats.filter(m => m.commits > 0 || m.filesModified > 0)

  return active
    .map(m => {
      const topModules = moduleRecords
        .map(mod => {
          const hit = mod.contributors.find(c => c.memberName === m.memberName)
          return hit ? { module: mod.module, filesTouched: hit.filesTouched } : null
        })
        .filter(Boolean)
        .sort((a, b) => b.filesTouched - a.filesTouched)
        .slice(0, 3)

      const allCommitMessages = []
      const seenCommit = new Set()
      const workItems = []
      for (const c of commits) {
        if (matchGithubUserToMember(c.authorUsername, c.author, members, aliases) !== m.memberName) continue
        const line = String(c.message || '').split(/\r?\n/)[0].trim()
        if (!line) continue
        allCommitMessages.push(line)
        if (workItems.length < 3 && !seenCommit.has(line.toLowerCase())) {
          seenCommit.add(line.toLowerCase())
          workItems.push(line)
        }
      }

      const summary = summarizeMemberCommits({
        totalCommits: m.commits,
        modules: topModules,
        commitMessages: allCommitMessages
      })

      return {
        memberName: m.memberName,
        initials: m.initials,
        color: m.color,
        commits: m.commits,
        filesModified: m.filesModified,
        modules: topModules,
        workItems,
        summary
      }
    })
    .sort((a, b) => b.commits - a.commits || b.filesModified - a.filesModified)
}
