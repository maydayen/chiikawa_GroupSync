const fs = require('fs')
const p = 'src/features/meetings/AvailabilityPanels.vue'
let s = fs.readFileSync(p, 'utf8')
const target = `async function proposeFromSlot(slot) {
  const meeting = await meetings.propose({
    project: project.selected,
    title: 'Team meeting',
    date: slot.date,
    start: slot.start,
    end: slot.end
  })
  if (meeting) project.notify(\`Proposed a team meeting on \${slot.date} at \${slot.start}.\`)
}`
const replacement = `async function proposeFromSlot(slot) {
  const meeting = await meetings.propose({
    project: project.selected,
    title: 'Team meeting',
    date: slot.date,
    start: slot.start,
    end: slot.end,
    attendees: project.members.map((m) => m.name),
    organizerName: currentUserName.value
  })
  if (meeting) {
    project.pushNotification(\`Meeting scheduled: Team meeting on \${slot.date} at \${slot.start} — \${project.members.length} member(s) added.\`)
    project.notify(\`Team meeting scheduled on \${slot.date} at \${slot.start}.\`)
  }
}`
if (!s.includes(target)) { console.log('NOT FOUND'); process.exit(1) }
s = s.replace(target, replacement)
fs.writeFileSync(p, s)
console.log('slot propose updated')
