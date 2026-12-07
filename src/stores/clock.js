import { shallowRef } from 'vue'
import { preferredTimeZone, preferredWeekStart, zonedParts } from '../utils/dateTime.js'

export const clock = shallowRef({instant:Date.now(),timeZone:preferredTimeZone(),weekStartDay:preferredWeekStart(),...zonedParts()})
export function refreshClock(instant=Date.now(),timeZone=preferredTimeZone()) {
  clock.value={instant,timeZone,weekStartDay:preferredWeekStart(),...zonedParts(instant,timeZone)}
}
// One minute-aligned timer, also refreshed after sleep, focus, or preference changes.
export function startClock({now=Date.now,schedule=setTimeout,cancel=clearTimeout,target=globalThis.window}={}) {
  let timer
  const tick=()=>{cancel(timer);const instant=now();refreshClock(instant);timer=schedule(tick,60000-instant%60000)}
  tick()
  target?.addEventListener('focus',tick)
  target?.addEventListener('storage',tick)
  target?.addEventListener('synkita-preferences',tick)
  target?.document?.addEventListener('visibilitychange',tick)
  return ()=>{cancel(timer);target?.removeEventListener('focus',tick);target?.removeEventListener('storage',tick);target?.removeEventListener('synkita-preferences',tick);target?.document?.removeEventListener('visibilitychange',tick)}
}
