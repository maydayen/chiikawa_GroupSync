<script setup>
import { computed, nextTick, ref } from 'vue'
import { useProjectStore } from '../../stores/project'
import { useMeetingsStore } from '../../stores/meetings'
import { useAvailabilityStore } from '../../stores/availability'
import { useCalendarStore } from '../../stores/calendar'
import { suggestMeetingSlots } from '../../services/ilmuService'
import { weekStart } from './calendar'
import Icon from '../../components/Icon.vue'

const props = defineProps({
  selected: { type: String, required: true },
  // Two-way binding of the meeting fields so the parent dialog's
  // title/date/start/end inputs are shared with this component.
  title: { type: String, required: true },
  date: { type: String, required: true },
  start: { type: String, required: true },
  end: { type: String, required: true }
})
const emit = defineEmits(['update:title', 'update:date', 'update:start', 'update:end', 'proposed', 'slot-applied'])

const project = useProjectStore()
const meetings = useMeetingsStore()
const availability = useAvailabilityStore()
const calendar = useCalendarStore()

const proposing = ref(false)
const suggesting = ref(false)
const suggestions = ref([])
const suggestError = ref('')

const projectMeetings = computed(() => meetings.forProject(project.selected)
  .slice()
  .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start)))
const memberName = (userId) => project.members.find((m) => m.id === userId)?.name || 'Member'
const memberColor = (userId) => project.members.find((m) => m.id === userId)?.color || '#64748b'

async function proposeMeeting() {
  if (!props.title.trim()) {
    project.notify('Give the meeting a title.')
    return false
  }
  if (props.end <= props.start) {
    project.notify('The end time must be after the start time.')
    return false
  }
  proposing.value = true
  const meeting = await meetings.propose({
    project: project.selected,
    title: props.title.trim(),
    date: props.date,
    start: props.start,
    end: props.end
  })
  proposing.value = false
  if (meeting) {
    emit('update:title', '')
    project.notify(`Proposed "${meeting.title}" for ${meeting.date}. Members can now respond.`)
    emit('proposed', meeting)
    return true
  }
  return false
}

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
      durationMinutes: Math.max(30, (Number(props.end.slice(0, 2)) * 60 + Number(props.end.slice(3))) - (Number(props.start.slice(0, 2)) * 60 + Number(props.start.slice(3)))),
      today: project.today
    })
    suggestions.value = result.slots || []
    if (!suggestions.value.length) {
      suggestError.value = result.reply || 'No slots found. Add more availability first.'
    } else {
      // Fill the form with the top suggestion.
      fillFromSlot(suggestions.value[0])
      project.notify('AI filled the best slot — pick a different one below if you prefer.')
    }
  } catch (e) {
    suggestError.value = e?.message || 'Could not get suggestions. Check your connection.'
  } finally {
    suggesting.value = false
  }
}

// Clicked suggested slot: highlight the card and fill the form fields.
const selectedSlotId = ref(null)
async function applySuggestedSlot(slot, index) {
  selectedSlotId.value = slot.id ?? index
  fillFromSlot(slot)
  // Let the parent apply the values, then scroll its Starts/Ends row into view.
  await nextTick()
  setTimeout(() => emit('slot-applied'), 40)
}

function fillFromSlot(slot) {
  emit('update:date', slot.date)
  emit('update:start', slot.start)
  emit('update:end', slot.end)
}

async function respond(meetingId, response) {
  await meetings.respond(meetingId, response)
  project.notify(response === 'confirmed' ? 'You confirmed this meeting.' : 'You rejected this meeting.')
}

async function cancelMeeting(meetingId) {
  await meetings.cancel(meetingId)
  project.notify('Meeting cancelled.')
}

async function toggleAttendance(meeting, userId, current) {
  await meetings.markAttendance(meeting.id, userId, !current)
}
defineExpose({ submitProposal: proposeMeeting })
</script>
<template>
  <div class="meeting-proposal">
    <button type="button" class="avail-suggest" :disabled="suggesting" @click="suggestSlots"><Icon name="Sparkles" :size="14" />{{ suggesting ? 'Finding best slots…' : 'AI: suggest best slots' }}</button>
    <p v-if="suggestError" class="avail-error" role="alert">{{ suggestError }}</p>
    <div v-if="suggestions.length" class="slot-list">
      <button v-for="(slot, i) in suggestions" :key="i" type="button" class="slot-item slot-pick" :class="{ picked: selectedSlotId === (slot.id ?? i) }" :title="slot.reason" @click="applySuggestedSlot(slot, i)">
        <span class="slot-score">{{ Math.round(slot.score) }}</span>
        <span class="slot-text"><strong>{{ slot.date }}</strong> {{ slot.start }}–{{ slot.end }}<small>{{ slot.reason }}</small></span>
      </button>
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
        <div class="meeting-actions">
          <button type="button" class="meeting-btn confirm" @click="respond(meeting.id, 'confirmed')">Confirm</button>
          <button type="button" class="meeting-btn reject" @click="respond(meeting.id, 'rejected')">Reject</button>
        </div>
        <div v-if="meeting.date <= project.today || meeting.status === 'confirmed'" class="meeting-attendance">
          <span class="avail-hint">Attendance:</span>
          <label v-for="response in meetings.responsesFor(meeting.id)" :key="response.userId" class="attendance-chip">
            <input type="checkbox" :checked="response.attended" @change="toggleAttendance(meeting, response.userId, response.attended)" />
            <span>{{ memberName(response.userId) }}</span>
          </label>
        </div>
        <button v-if="meeting.status !== 'cancelled'" type="button" class="meeting-cancel" @click="cancelMeeting(meeting.id)">Cancel meeting</button>
      </div>
    </div>
  </div>
</template>
<style>
.meeting-proposal{display:grid;gap:10px}
.slot-pick{width:100%;text-align:left;cursor:pointer;border:1px solid #e2d6f7;background:#f5f2fc;border-radius:7px;font:inherit;transition:background .15s ease,border-color .15s ease,box-shadow .15s ease}
.slot-pick:hover{background:#efeafd}
.slot-pick.picked{background:#eef2ff;border-color:#3b82f6;box-shadow:0 0 0 3px rgba(59,130,246,.25)}
.meeting-list{border-top:1px solid #f1f4f6;padding-top:12px}
</style>
