# Visual system

The product feels calm, clear and approachable: a navy workspace shell, pale blue project summary and spacious white panels. Sync adds warmth without competing with the task list.

- Primary navy #172D50; body #22344D; canvas #F6F8FB; border #E6EBF2; accent #1D4ED8.
- Inter headings and interface text, with system sans-serif fallbacks.
- Layout: 254px sidebar; persistent top bar; responsive content grid; mobile drawer below 760px.
- Standard spacing: 8, 12, 16, 24, 32, 40px. Cards use 10–13px radii; controls use 6–8px.
- Primary actions use navy, secondary actions outlined white. Text labels accompany all status colours.
- Common states: task/filter empty state; completion toast; overdue warning; expense validation; unavailable integrations clearly labelled. Add actual pending/error states when network services are implemented.
- Keyboard focus is visible. Forms use labels, navigation uses links, icon controls have accessible names, and animations respect prefers-reduced-motion.

## Page responsibilities
Dashboard: understand progress and find the next useful action.
Tasks: assign work, filter tasks and change status; integrations later.
Meetings: enter availability manually; team overlap algorithm and OCR later.
Budget: inspect and record expenses; receipt/resource tracking later.
Assistant: inspect Sync's project-state response and use a manual submission checklist; rubric analysis later.

## Mascot contract
Otter.vue takes normal/thinking/success/warning/urgent/sleeping. The body stays navy with cream pupil-free eyes and belly. Pebble colours encode states, with accessible text. Dashboard state derives from deterministic overdue/completion metrics; manual expression previews are isolated to the assistant page. Idle float/blink/tail motion, thinking tilt/spin, success bounce, warning nudge, urgent brief shake, sleeping breathe; all stop for reduced motion.

Demo interactions are intentionally ephemeral. No AI response, integration connection or saved record is claimed when none exists.

## High-contrast status palette
To do: white on #334155. In progress: white on #1D4ED8. Done: white on #087443. Overdue: white on #B91C1C. Warning/high priority: #422006 on #FBBF24. Labels remain visible so meaning does not depend on colour alone.


## Current visual refinement
Plus Jakarta Sans is the single sans-serif family for headings and controls. The font category list is treated as a range of options, not a request to mix dozens of faces. Compact tinted status pills follow the supplied reference: slate To do, blue In progress, amber Review and green Completed. Priority is coloured text, not another solid badge. Overdue remains a separate red label.

Syncy uses the supplied GroupSyncOtter-v3.vue artwork and scoped animations. The adapter maps sleeping to resting. No pupil dots have been added. Fluid gutters and minmax grids adapt to available width; mobile task rows become labelled cards. Keyboard focus, readable labels, hover/press feedback and reduced-motion support accompany the interactions.
