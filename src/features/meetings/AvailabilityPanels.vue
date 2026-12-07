<script setup>
import { computed, ref } from 'vue'
import { clock } from '../../stores/clock.js'
import { useProjectStore } from '../../stores/project'
import { useAuthStore } from '../../stores/auth'
import { useCalendarStore } from '../../stores/calendar'
import { useAvailabilityStore } from '../../stores/availability'
import { useMeetingsStore } from '../../stores/meetings'
import { extractScheduleFromImage, suggestMeetingSlots } from '../../services/ilmuService'
import { dateKey, parseDay, shiftDay, weekStart } from './calendar'
import Icon from '../../components/Icon.vue'

const project = useProjectStore()
const auth = useAuthStore()
const calendar = useCalendarStore()
const availability = useAvailabilityStore()
const meetings = useMeetingsStore()

const props = defineProps({
  selected: { type: String, required: true },
  section: { type: String, default: 'all' }
})
const emit = defineEmits(['availability-changed'])
function showSection(name) {
  return !props.section || props.section === 'all' || props.section === name
}

// ===== My availability =====
const availDate = ref(props.selected)
const availStart = ref('13:00')
const availEnd = ref('15:00')
const availKind = ref('busy')
const availNote = ref('')
const myId = computed(() => auth.user?.id || (project.members.find(m => m.name === 'You')?.name ?? 'me'))
const myRows = computed(() => availability.mine(project.selected, myId.value)
  .slice()
  .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start)))

// Date inputs may arrive as DD/MM/YYYY; normalize strictly to YYYY-MM-DD.
function normalizeDateInput(value) {
  const raw = String(value || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(raw)
  if (m) {
    const key = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return key
  }
  return ''
}
// Times become consistent HH:mm 24-hour strings ('9' / '9:5' -> '09:05').
function normalizeTimeInput(value) {
  const m = /^(\d{1,2}):(\d{1,2})/.exec(String(value || '').trim())
  if (!m) return ''
  const h = Number(m[1]), min = Number(m[2])
  if (h > 23 || min > 59) return ''
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

async function saveAvailability() {
  const date = normalizeDateInput(availDate.value) || project.today
  const start = normalizeTimeInput(availStart.value)
  const end = normalizeTimeInput(availEnd.value)
  if (!date) { project.notify('Choose a valid date (DD/MM/YYYY or YYYY-MM-DD).'); return }
  if (!start || !end || end <= start) {
    project.notify('The end time must be after the start time.')
    return
  }
  try {
    await availability.save({
      id: null,
      project: project.selected,
      userId: myId.value,
      date,
      start,
      end,
      kind: availKind.value,
      note: availNote.value.trim()
    })
  } catch (e) {
    project.notify('Could not save availability: ' + (e?.message || 'database error.'))
    return
  }
  availNote.value = ''
  project.notify(availKind.value === 'busy' ? 'Busy time saved.' : 'Available time saved.')
  emit('availability-changed')
}

async function removeAvailability(id) {
  await availability.remove(id)
  project.notify('Entry removed.')
}

// ===== Team availability (shared mode) =====
const weekDays = computed(() => Array.from({ length: 7 }, (_, i) => shiftDay(weekStart(props.selected, clock.value.weekStartDay ?? 1), i)))
function memberRows(memberId) {
  return availability.forProject(project.selected).filter((r) => r.userId === memberId)
}
function memberDayEntries(memberId, day) {
  return memberRows(memberId).filter((r) => r.date === day)
}
function daySummary(memberId, day) {
  const entries = memberDayEntries(memberId, day)
  if (!entries.length) return 'Free all day'
  return entries.map((r) => '' + (r.kind === 'busy' ? 'Busy' : 'Free') + ' '+ r.start + '–' + r.end + (r.note ? ' (' + r.note + ')' : '')).join(', ')
}
function weekSummary(memberId) {
  const entries = memberRows(memberId).slice().sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
  if (!entries.length) return 'No entries this week'
  return entries.map((r) => (r.kind === 'busy' ? 'Busy' : 'Free') + ' '+ r.date.slice(5) + ' '+ r.start + '–' + r.end + (r.note ? ' (' + r.note + ')' : '')).join('; ')
}
function memberBusyOn(memberId, day) {
  return memberDayEntries(memberId, day).filter((r) => r.kind === 'busy').length
}

// ===== Timetable upload / OCR =====
const fileInput = ref(null)
const uploadName = ref('')
const uploadMime = ref('')
const uploadBase64 = ref('')
const extracting = ref(false)
const extractError = ref('')
const extractedEvents = ref([])
const checkedEvents = ref([])

function browseTimetable() { fileInput.value?.click() }
function onTimetableChange(event) {
  const file = event.target?.files?.[0]
  if (!file) return
  if (file.size > 6 * 1024 * 1024) {
    extractError.value = 'That image is too large. Please use a file under 6 MB.'
    event.target.value = ''
    return
  }
  uploadName.value = file.name
  uploadMime.value = file.type || 'image/png'
  const reader = new FileReader()
  reader.onload = () => {
    if (typeof reader.result === 'string') uploadBase64.value = reader.result.split(',')[1] || ''
    extractError.value = ''
  }
  reader.readAsDataURL(file)
  event.target.value = ''
}

async function extractSchedule() {
  if (!uploadBase64.value || extracting.value) return
  extracting.value = true
  extractError.value = ''
  try {
    const result = await extractScheduleFromImage({
      fileBase64: uploadBase64.value,
      fileMimeType: uploadMime.value,
      referenceDate: weekStart(props.selected)
    })
    extractedEvents.value = (result.events || []).map((e) => ({
      title: String(e.title || 'Class'),
      date: normalizeDateInput(e.date) || props.selected,
      start: normalizeTimeInput(e.start) || '09:00',
      end: normalizeTimeInput(e.end) || '10:00',
      kind: ['busy', 'team', 'personal', 'deadline'].includes(e.kind) ? e.kind : 'busy'
    }))
    checkedEvents.value = extractedEvents.value.map((_, i) => i)
    if (!extractedEvents.value.length) extractError.value = result.reply || 'No classes were detected. Try a clearer screenshot.'
    else project.notify(`Extracted ${extractedEvents.value.length} events from ${uploadName.value}. Review and add them below.`)
  } catch (e) {
    extractError.value = e?.message || 'Could not read the timetable. Check your connection and try again.'
  } finally {
    extracting.value = false
  }
}

async function importExtracted() {
  const chosen = extractedEvents.value.filter((_, i) => checkedEvents.value.includes(i))
  let saved = 0
  for (const event of chosen) {
    try {
      await calendar.save({ id: null, project: project.selected, location: '', note: 'Imported from timetable', ...event })
      saved++
    } catch (e) {
      console.error('Failed to import timetable event:', e)
      project.notify(`Could not save "${event.title}": ${e?.message || 'database error.'}`)
    }
  }
  if (!saved) return
  project.notify(`Added ${saved} event${saved === 1 ? '' : 's'} to the calendar.`)
  emit('availability-changed')
  extractedEvents.value = []
  checkedEvents.value = []
  uploadBase64.value = ''
  uploadName.value = ''
}

// ===== Meeting proposals =====
const propTitle = ref('')
const propDate = ref(props.selected)
const propStart = ref('14:00')
const propEnd = ref('15:00')
const proposing = ref(false)
const projectMeetings = computed(() => meetings.forProject(project.selected)
  .slice()
  .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start)))
const memberName = (userId) => project.members.find((m) => m.id === userId)?.name || 'Member'
const memberColor = (userId) => project.members.find((m) => m.id === userId)?.color || '#64748b'

async function proposeMeeting() {
  if (!propTitle.value.trim()) {
    project.notify('Give the meeting a title.')
    return
  }
  const date = normalizeDateInput(propDate.value)
  const start = normalizeTimeInput(propStart.value)
  const end = normalizeTimeInput(propEnd.value)
  if (!date) { project.notify('Choose a valid date (DD/MM/YYYY or YYYY-MM-DD).'); return }
  if (!start || !end || end <= start) {
    project.notify('The end time must be after the start time.')
    return
  }
  proposing.value = true
  const meeting = await meetings.propose({
    project: project.selected,
    title: propTitle.value.trim(),
    date,
    start,
    end
  })
  proposing.value = false
  if (meeting) {
    propTitle.value = ''
    project.notify(`Proposed "${meeting.title}" for ${meeting.date}. Members can now respond.`)
  } else {
    project.notify('Could not save the meeting proposal. Please try again.')
  }
}

const rescheduleFor = ref(null)
const rescheduleDate = ref('')
const rescheduleStart = ref('')
function startReschedule(meeting) {
  rescheduleFor.value = meeting.id
  rescheduleDate.value = meeting.date
  rescheduleStart.value = meeting.start
}
async function confirmReschedule(meeting) {
  if (!rescheduleDate.value || !rescheduleStart.value) return
  await meetings.reschedule(meeting.id, rescheduleDate.value, rescheduleStart.value)
  rescheduleFor.value = null
  project.notify('New time suggested — members will be asked to respond again.')
}

async function respond(meetingId, response) {
  await meetings.respond(meetingId, response)
  // Update the calendar marker for this proposal (pending -> confirmed/cancelled)
  const marker = calendar.events.find((e) => e.meetingId === meetingId)
  if (marker) {
    const all = meetings.responsesFor(meetingId)
    const meeting = meetings.meetings.find((m) => m.id === meetingId)
    if (meeting) {
      marker.title = meeting.title.replace(' (pending)','') + (meeting.status === 'proposed' ? ' (pending)' : '')
      marker.status = meeting.status
    }
    await calendar.save(marker)
  }
  project.notify(response === 'confirmed' ? 'You confirmed this meeting.' : 'You rejected this meeting.')
}

async function toggleAttendance(meeting, userId, current) {
  await meetings.markAttendance(meeting.id, userId, !current)
}

async function cancelMeeting(meetingId) {
  await meetings.cancel(meetingId)
  project.notify('Meeting cancelled.')
}

// ===== AI slot suggestions =====
const suggesting = ref(false)
const suggestions = ref([])
const suggestError = ref('')

async function suggestSlots() {
  if (suggesting.value) return
  suggesting.value = true
  suggestError.value = ''
  try {
    const result = await suggestMeetingSlots({
      availability: availability.forProject(project.selected),
      busyEvents: calendar.events.filter((e) => e.project === project.selected),
      members: project.members.map((m) => ({ id: m.id, name: m.name })),
      weekStart: weekStart(props.selected),
      durationMinutes: 60,
      today: project.today
    })
    suggestions.value = result.slots || []
    if (!suggestions.value.length) suggestError.value = result.reply || 'No slots found. Add more availability first.'
    else project.notify('AI suggested meeting slots below — propose one with a click.')
  } catch (e) {
    suggestError.value = e?.message || 'Could not get suggestions. Check your connection.'
  } finally {
    suggesting.value = false
  }
}

async function proposeFromSlot(slot) {
  const meeting = await meetings.propose({
    project: project.selected,
    title: 'Team meeting',
    date: slot.date,
    start: slot.start,
    end: slot.end
  })
  if (meeting) project.notify(`Proposed a team meeting on ${slot.date} at ${slot.start}.`)
}
</script>
<template>
  <div class="avail-panels" :class="'section-' + (section || 'all')">
    <!-- My availability -->
    <div v-show="showSection('availability')" class="avail-panel">
      <div class="calendar-filter-title">MY AVAILABILITY</div>
      <div class="avail-form">
        <input type="date" v-model="availDate" aria-label="Availability date">
        <div class="avail-row">
          <input type="time" v-model="availStart" aria-label="Start time">
          <input type="time" v-model="availEnd" aria-label="End time">
        </div>
        <div class="avail-kind">
          <button type="button" :class="{ chosen: availKind === 'busy' }" @click="availKind = 'busy'">Busy</button>
          <button type="button" :class="{ chosen: availKind === 'available' }" @click="availKind = 'available'">Free</button>
        </div>
        <input v-model="availNote" maxlength="80" placeholder="Note (optional), e.g. class name">
        <button type="button" class="avail-save" @click="saveAvailability"><Icon name="Plus" :size="14" />Save time</button>
      </div>
      <div v-if="myRows.length" class="avail-list">
        <div v-for="row in myRows" :key="row.id" class="avail-item" :class="row.kind">
          <span class="avail-kind-dot"></span>
          <span class="avail-item-text"><strong>{{ row.kind === 'busy' ? 'Busy' : 'Free' }}</strong> {{ row.date }} · {{ row.start }}–{{ row.end }}<small v-if="row.note">{{ row.note }}</small></span>
          <button type="button" class="avail-remove" :aria-label="`Remove ${row.kind} entry`" @click="removeAvailability(row.id)"><Icon name="X" :size="12" /></button>
        </div>
      </div>
      <p v-else class="avail-empty">No entries yet. Mark when you are busy or free.</p>
    </div>

    <!-- Timetable upload -->
    <div v-show="showSection('timetable')" class="avail-panel">
      <div class="calendar-filter-title">TIMETABLE SCREENSHOT</div>
      <p class="avail-hint">Upload a class timetable image — AI extracts the schedule with OCR.</p>
      <input ref="fileInput" type="file" accept="image/*" class="sr-only" @change="onTimetableChange" />
      <button type="button" class="avail-upload" @click="browseTimetable">
        <Icon name="Upload" :size="14" />{{ uploadName || 'Choose image' }}
      </button>
      <button type="button" class="avail-save" :disabled="!uploadBase64 || extracting" @click="extractSchedule">
        {{ extracting ? 'Extracting…' : 'Extract schedule with AI' }}
      </button>
      <p v-if="extractError" class="avail-error" role="alert">{{ extractError }}</p>
      <div v-if="extractedEvents.length" class="extract-list">
        <label v-for="(event, i) in extractedEvents" :key="i" class="extract-item">
          <input type="checkbox" v-model="checkedEvents" :value="i" />
          <span><strong>{{ event.title }}</strong> {{ event.date }} · {{ event.start }}–{{ event.end }}</span>
        </label>
        <button type="button" class="avail-save" @click="importExtracted"><Icon name="CalendarDays" :size="14" />Add {{ checkedEvents.length }} to calendar</button>
      </div>
    </div>

    <!-- Team availability (shared mode) -->
    <div v-show="showSection('team')" class="avail-panel">
      <div class="calendar-filter-title">TEAM AVAILABILITY</div>
      <p class="avail-hint">{{ auth.isSignedIn ? 'Busy days this week per member (dark = busy).' : 'Local team schedule — busy days marked dark.' }}</p>
      <div v-for="member in project.members" :key="member.id || member.name" class="team-avail-row">
        <span class="avatar" :style="{ background: member.color }">{{ member.initials }}</span>
        <div class="team-avail-days">
          <span v-for="day in weekDays" :key="day" class="team-avail-day" :class="{ busy: memberBusyOn(member.id || member.name, day) > 0, free: memberDayEntries(member.id || member.name, day).some((r) => r.kind === 'available') }" :title="`${member.name} · ${day}: ${daySummary(member.id || member.name, day)}`">{{ Number(day.slice(-2)) }}</span>
        </div>
        <span class="team-avail-times">{{ member.name }} · {{ weekSummary(member.id || member.name) }}</span>
      </div>
    </div>

    <!-- Meeting proposals -->
    <div v-show="showSection('team')" class="avail-panel">
      <div class="calendar-filter-title">MEETINGS</div>
      <div class="avail-form">
        <input v-model="propTitle" maxlength="80" placeholder="Meeting title, e.g. Sprint planning">
        <input type="date" v-model="propDate" aria-label="Meeting date">
        <div class="avail-row">
          <input type="time" v-model="propStart" aria-label="Meeting start">
          <input type="time" v-model="propEnd" aria-label="Meeting end">
        </div>
        <button type="button" class="avail-save" :disabled="proposing" @click="proposeMeeting"><Icon name="CalendarPlus" :size="14" />{{ proposing ? 'Proposing…' : 'Propose meeting' }}</button>
        <button type="button" class="avail-suggest" :disabled="suggesting" @click="suggestSlots"><Icon name="Sparkles" :size="14" />{{ suggesting ? 'Thinking…' : 'AI: suggest best slots' }}</button>
      </div>
      <p v-if="suggestError" class="avail-error" role="alert">{{ suggestError }}</p>
      <div v-if="suggestions.length" class="slot-list">
        <div v-for="(slot, i) in suggestions" :key="i" class="slot-item">
          <span class="slot-score">{{ Math.round(slot.score) }}</span>
          <span class="slot-text"><strong>{{ slot.date }}</strong> {{ slot.start }}–{{ slot.end }}<small>{{ slot.reason }}</small></span>
          <button type="button" class="avail-save" @click="proposeFromSlot(slot)">Propose</button>
        </div>
      </div>
      <div class="meeting-list">
        <div v-for="meeting in projectMeetings" :key="meeting.id" class="meeting-item">
          <div class="meeting-head">
            <strong>{{ meeting.title }}</strong>
            <span class="meeting-status" :class="meeting.status">{{ meeting.status }}</span>
          </div>
          <span class="meeting-when">{{ meeting.date }} · {{ meeting.start }}–{{ meeting.end }}</span>
          <div class="meeting-responses">
            <span v-for="response in meetings.responsesFor(meeting.id)" :key="response.userId" class="meeting-member" :style="{ borderColor: memberColor(response.userId) }" :title="`${memberName(response.userId)}: ${response.response}${response.attended ? ' · attended' : ''}`">{{ memberName(response.userId).slice(0, 2).toUpperCase() }}</span>
          </div>
          <div v-if="!auth.isSignedIn || meetings.myResponse(meeting.id, auth.user?.id || 'me')?.response !== 'cancelled'" class="meeting-actions">
            <button type="button" class="meeting-btn confirm" @click="respond(meeting.id, 'confirmed')">Confirm</button>
            <button type="button" class="meeting-btn reject" @click="respond(meeting.id, 'rejected')">Reject</button>
            <button type="button" class="meeting-btn suggest" @click="startReschedule(meeting)">Suggest new time</button>
            <div v-if="rescheduleFor===meeting.id" class="reschedule-row">
              <input type="date" v-model="rescheduleDate" aria-label="New date">
              <input type="time" v-model="rescheduleStart" aria-label="New start time">
              <button type="button" class="avail-save" @click="confirmReschedule(meeting)">Suggest</button>
            </div>
          </div>
          <div v-if="meeting.date <= project.today || meeting.status === 'confirmed'" class="meeting-attendance">
            <span class="avail-hint">Attendance:</span>
            <label v-for="response in meetings.responsesFor(meeting.id)" :key="response.userId" class="attendance-chip">
              <input type="checkbox" :checked="response.attended" :disabled="!auth.isSignedIn" @change="toggleAttendance(meeting, response.userId, response.attended)" />
              <span>{{ memberName(response.userId) }}</span>
            </label>
          </div>
          <button v-if="meeting.status !== 'cancelled'" type="button" class="meeting-cancel" @click="cancelMeeting(meeting.id)">Cancel meeting</button>
        </div>
        <p v-if="!projectMeetings.length" class="avail-empty">No meetings yet. Propose one or let AI suggest slots.</p>
      </div>
    </div>
  </div>
</template>
