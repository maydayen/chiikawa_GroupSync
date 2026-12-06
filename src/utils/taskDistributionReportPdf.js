import { formatTimestamp } from './dateTime.js'
function escHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function buildWorkloadBarSvg(members = []) {
  if (!members.length) return ''
  const maxHours = Math.max(1, ...members.map(m => Number(m.hours) || 0))
  const barHeight = 22
  const gap = 12
  const width = 620
  const labelW = 140
  const valueW = 90
  const chartW = width - labelW - valueW
  const height = members.length * (barHeight + gap) + 14

  const rows = members.map((m, idx) => {
    const y = idx * (barHeight + gap) + 6
    const h = Number(m.hours) || 0
    const fillW = Math.max(4, Math.round((h / maxHours) * chartW))
    const color = m.loadLabel === 'Above Average'
      ? '#4338ca'
      : m.loadLabel === 'Lighter Load'
        ? '#0ea5e9'
        : '#1d4ed8'
    return (
      `<text x="0" y="${y + 15}" font-size="11.5" font-weight="600" fill="#1e293b">${escHtml(m.member)}</text>` +
      `<rect x="${labelW}" y="${y}" width="${chartW}" height="${barHeight}" rx="6" fill="#f1f5f9" />` +
      `<rect x="${labelW}" y="${y}" width="${fillW}" height="${barHeight}" rx="6" fill="${color}" />` +
      `<text x="${labelW + chartW + 10}" y="${y + 15}" font-size="11" font-weight="700" fill="#334155">${h}h (${m.sharePercent}%)</text>`
    )
  }).join('')

  return `<svg width="100%" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Workload distribution bar chart">${rows}</svg>`
}

function buildPrioritySvg(priorityChart = []) {
  const total = priorityChart.reduce((s, p) => s + (Number(p.count) || 0), 0)
  if (!total) return ''
  const colors = { High: '#dc2626', Medium: '#d97706', Low: '#2563eb' }
  const width = 620
  let offset = 0
  const rects = priorityChart.map(p => {
    const segW = Math.round(((Number(p.count) || 0) / total) * width)
    const x = offset
    offset += segW
    return `<rect x="${x}" y="0" width="${Math.max(0, segW)}" height="16" fill="${colors[p.label] || '#64748b'}" />`
  }).join('')
  const legends = priorityChart.map((p, i) => {
    const x = i * 180
    return (
      `<rect x="${x}" y="26" width="10" height="10" rx="2" fill="${colors[p.label] || '#64748b'}" />` +
      `<text x="${x + 15}" y="35" font-size="11" fill="#334155">${escHtml(p.label)}: ${p.count} (${p.percent}%)</text>`
    )
  }).join('')

  return `<svg width="100%" viewBox="0 0 ${width} 42" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Task priority breakdown">${rects}${legends}</svg>`
}

export function buildTaskDistributionReportHtml(report) {
  const meta = report?.meta || {}
  const overview = report?.overview || {}
  const taskAnalysis = report?.taskAnalysis || {}
  const allocations = Array.isArray(report?.allocations) ? report.allocations : []
  const workload = report?.workload || {}
  const skillMatching = report?.skillMatching || {}
  const timeline = report?.timelineFeasibility || {}
  const missing = Array.isArray(report?.missingInformation) ? report.missingInformation : []
  const narratives = report?.narratives || {}
  const approval = report?.approvalDetails || {}

  const genDate = meta.generatedAt ? formatTimestamp(meta.generatedAt) : formatTimestamp(Date.now())
  const approvedDate = approval.approvedAt ? formatTimestamp(approval.approvedAt) : 'Pending approval'

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escHtml(meta.reportTitle || 'AI Task Distribution Report')}</title>
<style>
  body { font-family: 'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif; color: #1e293b; margin: 0; padding: 28px 34px; line-height: 1.5; font-size: 12.5px; }
  .doc-head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #132b55; padding-bottom: 14px; margin-bottom: 16px; }
  .doc-head h1 { margin: 0 0 4px; font-size: 20px; color: #132b55; }
  .doc-head p { margin: 0; font-size: 12px; color: #64748b; }
  .status-pill { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; }
  .status-pill.confirmed { background: #dcfce7; color: #166534; }
  .status-pill.pending { background: #fef3c7; color: #92400e; }
  .status-pill.discarded { background: #f1f5f9; color: #475569; }
  .meta-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; margin-bottom: 16px; font-size: 11.5px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #fff; }
  .kpi span { display: block; font-size: 10px; font-weight: 700; text-transform: uppercase; color: #64748b; }
  .kpi strong { font-size: 18px; color: #132b55; }
  h2 { font-size: 14px; color: #132b55; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin: 18px 0 8px; page-break-after: avoid; }
  p { margin: 0 0 10px; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; font-size: 11px; page-break-inside: auto; }
  tr { page-break-inside: avoid; }
  th, td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; color: #334155; font-weight: 700; }
  .callout { background: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #d97706; border-radius: 6px; padding: 10px 12px; margin: 10px 0 14px; }
  .callout strong { display: block; color: #92400e; margin-bottom: 4px; font-size: 11.5px; }
  .chart-box { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; margin: 8px 0 14px; background: #fff; }
  ul { margin: 6px 0 12px; padding-left: 18px; }
  li { margin-bottom: 4px; }
  .approval-box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; background: #f8fafc; display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 16px; font-size: 11.5px; }
  .doc-footer { margin-top: 22px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: 10.5px; color: #64748b; display: flex; justify-content: space-between; }
  @media print { body { padding: 0; } }
</style>
</head>
<body>
  <div class="doc-head">
    <div>
      <h1>${escHtml(meta.reportTitle || 'AI Task Distribution Report')}</h1>
      <p>${escHtml(meta.projectName)} &middot; ${escHtml(meta.course || 'Project Workspace')}</p>
    </div>
    <div>
      <span class="status-pill ${escHtml(meta.approvalStatus || 'pending')}">${escHtml(meta.approvalStatusLabel || 'Pending Approval')}</span>
    </div>
  </div>

  <div class="meta-grid">
    <div><strong>Project Name:</strong> ${escHtml(meta.projectName)}</div>
    <div><strong>Target Deadline:</strong> ${escHtml(meta.projectDeadline || 'TBD')}</div>
    <div><strong>Report Generated:</strong> ${escHtml(genDate)}</div>
    <div><strong>Prepared By:</strong> ${escHtml(meta.generatedBy || 'Team Member')}</div>
    <div><strong>Requirements Source:</strong> ${escHtml(overview.rubricFileName || 'Not attached')}</div>
    <div><strong>Approval Status:</strong> ${escHtml(meta.approvalStatusLabel || 'Pending')}</div>
  </div>

  <div class="kpis">
    <div class="kpi"><span>Team Members</span><strong>${overview.memberCount ?? 0}</strong></div>
    <div class="kpi"><span>Evaluated Tasks</span><strong>${taskAnalysis.totalTasks ?? 0}</strong></div>
    <div class="kpi"><span>Total Effort Hours</span><strong>${workload.totalHours ?? 0}h</strong></div>
    <div class="kpi"><span>Feasibility</span><strong>${escHtml(timeline.feasibilityStatus || 'Evaluated')}</strong></div>
  </div>

  <h2>1. Project and Team Overview</h2>
  <p>${escHtml(narratives.projectTeamOverviewNarrative || '')}</p>
  <table>
    <thead><tr><th>Member</th><th>Role</th><th>Recorded Skills</th><th>Availability Records</th><th>Assigned Tasks</th><th>Evaluated Hours</th></tr></thead>
    <tbody>
      ${(overview.teamRoster || []).map(m => `<tr><td><strong>${escHtml(m.name)}</strong></td><td>${escHtml(m.role)}</td><td>${escHtml(m.skillsDisplay)}</td><td>${escHtml(m.availabilityDisplay)}</td><td>${m.proposedTaskCount}</td><td>${m.totalProposedHours}h</td></tr>`).join('')}
    </tbody>
  </table>

  <h2>2. Task Analysis</h2>
  <p>${escHtml(narratives.taskAnalysisNarrative || '')}</p>
  <div class="chart-box">${buildPrioritySvg(taskAnalysis.priorityChart || [])}</div>

  <h2>3. AI-Generated Task Allocation with Explanations</h2>
  <p>${escHtml(narratives.allocationRationaleNarrative || '')}</p>
  <table>
    <thead><tr><th>#</th><th>Task</th><th>Origin / State</th><th>Assignee</th><th>Duration &amp; Basis</th><th>Priority / Due</th><th>Assignment Explanation</th></tr></thead>
    <tbody>
      ${allocations.map(a => `<tr><td>${a.index}</td><td><strong>${escHtml(a.title)}</strong></td><td>${escHtml(a.origin)}<br><small>${escHtml(a.assignmentState)}</small></td><td><strong>${escHtml(a.owner)}</strong><br><small>Prev: ${escHtml(a.previousOwner)}</small></td><td>${escHtml(a.effortDisplay)}<br><small>${escHtml(a.durationBasis)}</small></td><td>${escHtml(a.priority)}<br>${escHtml(a.due)}</td><td>${escHtml(a.explanation)}${a.availabilityWarning ? `<br><em>Warning: ${escHtml(a.availabilityWarning)}</em>` : ''}</td></tr>`).join('')}
    </tbody>
  </table>

  <h2>4. Workload Distribution Analysis</h2>
  <p>${escHtml(narratives.workloadAnalysisNarrative || '')}</p>
  <div class="chart-box">${buildWorkloadBarSvg(workload.members || [])}</div>
  <table>
    <thead><tr><th>Member</th><th>Tasks</th><th>Total Hours</th><th>Share</th><th>Deviation vs Mean (${workload.meanHoursPerMember ?? 0}h)</th><th>Status</th></tr></thead>
    <tbody>
      ${(workload.members || []).map(w => `<tr><td><strong>${escHtml(w.member)}</strong></td><td>${w.taskCount}</td><td>${w.hours}h</td><td>${w.sharePercent}%</td><td>${w.deltaFromMeanHours >= 0 ? `+${w.deltaFromMeanHours}h` : `${w.deltaFromMeanHours}h`}</td><td>${escHtml(w.loadLabel)}</td></tr>`).join('')}
    </tbody>
  </table>

  <h2>5. Skill Matching Analysis</h2>
  <p>${escHtml(narratives.skillMatchingNarrative || '')}</p>
  <table>
    <thead><tr><th>Task</th><th>Assignee</th><th>Required Skills</th><th>Recorded Member Skills</th><th>Alignment</th></tr></thead>
    <tbody>
      ${(skillMatching.rows || []).map(s => `<tr><td>${escHtml(s.title)}</td><td>${escHtml(s.owner)}</td><td>${escHtml(s.requiredSkills)}</td><td>${escHtml(s.memberSkills)}</td><td>${escHtml(s.matchStatus)}</td></tr>`).join('')}
    </tbody>
  </table>

  <h2>6. Timeline and Deadline Feasibility</h2>
  <p>${escHtml(narratives.timelineFeasibilityNarrative || '')}</p>
  <table>
    <thead><tr><th>Task</th><th>Assignee</th><th>Priority</th><th>Due Date</th><th>Days Left</th><th>Conflict Check</th></tr></thead>
    <tbody>
      ${(timeline.rows || []).map(t => `<tr><td>${escHtml(t.title)}</td><td>${escHtml(t.owner)}</td><td>${escHtml(t.priority)}</td><td>${escHtml(t.due)}</td><td>${t.daysUntilDue === null ? 'N/A' : `${t.daysUntilDue}d`}</td><td>${escHtml(t.conflictNote)}</td></tr>`).join('')}
    </tbody>
  </table>

  <h2>7. Risk Assessment and AI Recommendations</h2>
  <p>${escHtml(narratives.riskAssessmentNarrative || '')}</p>
  ${missing.length ? `<div class="callout"><strong>Identified Missing Information (Not Fabricated)</strong><ul>${missing.map(item => `<li>${escHtml(item)}</li>`).join('')}</ul></div>` : ''}
  <table>
    <thead><tr><th>Severity</th><th>Area</th><th>Risk Description</th><th>Recommended Mitigation</th></tr></thead>
    <tbody>
      ${(narratives.risks || []).map(r => `<tr><td><strong>${escHtml(r.severity)}</strong></td><td>${escHtml(r.area)}</td><td>${escHtml(r.description)}</td><td>${escHtml(r.mitigation)}</td></tr>`).join('')}
    </tbody>
  </table>
  <ul>
    ${(narratives.recommendations || []).map(rec => `<li>${escHtml(rec)}</li>`).join('')}
  </ul>

  <h2>8. Executive Summary</h2>
  <p>${escHtml(narratives.executiveSummary || '')}</p>

  <h2>9. Approval and Confirmation Details</h2>
  <div class="approval-box">
    <div><strong>Project Name:</strong> ${escHtml(meta.projectName)}</div>
    <div><strong>Approval Status:</strong> ${escHtml(approval.approvalStatusLabel || meta.approvalStatusLabel)}</div>
    <div><strong>Report Generated:</strong> ${escHtml(genDate)}</div>
    <div><strong>Approved Timestamp:</strong> ${escHtml(approvedDate)}</div>
    <div><strong>Approved By:</strong> ${escHtml(approval.approvedBy || 'Pending confirmation')}</div>
    <div><strong>Assignments Summary:</strong> ${approval.confirmedAssignmentsCount ?? 0} confirmed · ${approval.userModifiedCount ?? 0} modified by user</div>
  </div>

  <div class="doc-footer">
    <span>SyncKita &middot; Ask Syncy AI Task Distribution Report</span>
    <span>${escHtml(meta.projectName)} &middot; ${escHtml(meta.approvalStatusLabel)}</span>
  </div>
</body>
</html>`
}

export function printTaskDistributionReportPdf(report) {
  if (typeof document === 'undefined' || !report) return
  const html = buildTaskDistributionReportHtml(report)
  const iframe = document.createElement('iframe')
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  iframe.setAttribute('aria-hidden', 'true')
  document.body.appendChild(iframe)
  const doc = iframe.contentWindow?.document
  if (!doc) {
    iframe.remove()
    window.print()
    return
  }
  doc.open()
  doc.write(html)
  doc.close()
  setTimeout(() => {
    iframe.contentWindow?.focus()
    iframe.contentWindow?.print()
    setTimeout(() => iframe.remove(), 1500)
  }, 180)
}
