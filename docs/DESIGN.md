# GroupSync visual system

The welcome page uses a deep-blue-to-sky gradient, a restrained glass navigation bar, translucent workspace samples, and a tapered transition into Syncy's introduction. The workspace uses muted blue, sage, lavender, and cream with readable dark text and white content surfaces.

## Typography and materials

Plus Jakarta Sans is the single interface family with system sans-serif fallbacks. Fluid spacing and type scales preserve hierarchy on smaller screens. Translucency is reserved for navigation, the workspace frame, and selected landing panels; task and calendar content stays easy to read. Unsupported backdrop filters have opaque fallbacks.

Task status pills use slate for To do, blue for In progress, amber for Review, and green for Completed (internal value Done). Priority uses coloured text. Interactive status controls include a downward chevron, pointer cursor, hover shadow, and focus feedback. Labels carry meaning independently of colour.

## Page responsibilities

- Welcome introduces the workspace and offers an interactive team/personal perspective switch.
- Sign-in introduces Syncy and opens the demo workspace. No password, account creation, or real authentication is implied.
- Dashboard shows project progress and next actions within the glass workspace frame.
- Tasks supports creation, filters, search, and direct status changes; mobile rows become labelled cards.
- Meetings & schedule offers a mini calendar, category filters, day/week/month views, period navigation, a daily agenda, and event creation/editing/deletion. Overlapping events share available width. Calendar times are MYT, 07:00–22:00. Google Calendar is not connected.
- Budget supports demo expenses and totals.
- Assistant previews Syncy's expressions, rule-based project signals, and a manual submission checklist.

## Motion and accessibility

Motion uses short opacity and transform transitions for page changes, buttons, and small surfaces. Shadows provide hover feedback. Cloud artwork and glass blurs remain static; there is no animation library or scroll animation loop. Global reduced-motion rules stop transitions and animations, including Syncy. Forms have labels, native selects retain keyboard behaviour, dialogs use native focus trapping and Escape dismissal, and focus indicators remain visible.

The workspace switches to a mobile drawer below 760px. Calendar Day view fits narrow screens; Week view preserves readable columns through internal horizontal scrolling. The calendar sidebar hides below 1000px while the main view controls stay available.

## Mascot and demo boundaries

Syncy uses the supplied GroupSyncOtter-v3.vue artwork, maintained in src/components/Syncy.vue, with scoped SVG animations. Otter.vue adapts existing normal/thinking/success/warning/urgent/sleeping states and maps sleeping to resting. Clicking Syncy replays its reaction. Dashboard expression is derived from deterministic project metrics.

People, tasks, meetings, and expenses are fictional. Reference date: 2026-12-01. Edits reset on reload. Demo sign-in stores only a tab-scoped session flag; it is not a security boundary. No live AI, external integration, or persistent storage is claimed.
