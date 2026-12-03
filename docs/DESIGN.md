# GroupSync visual system

The welcome page keeps its centered hero, five scattered cards, and soft grid. Off-white surfaces, blue/lavender light, glass navigation, readable navy text, and the original small illustrated Syncy near the CTA refine the composition. Cards stay visible until the visitor chooses See how it works; scrolling alone never hides them. The workspace uses muted blue, sage, lavender, and cream with readable dark text and white content surfaces.

## Typography and materials

Welcome and sign-in use Plus Jakarta Sans with system fallbacks. The workspace uses the native system sans-serif stack for a compact application feel. Fluid spacing and type scales preserve hierarchy on smaller screens. Translucency is reserved for navigation, the workspace frame, and selected landing panels; task and calendar content stays easy to read. Unsupported backdrop filters have opaque fallbacks.

Task status pills use slate for To do, blue for In progress, amber for Review, and green for Completed (internal value Done). Priority uses coloured text. Interactive status controls include a downward chevron, pointer cursor, hover shadow, and focus feedback. Labels carry meaning independently of colour.

## Page responsibilities

- Welcome introduces the workspace and offers an interactive team/personal perspective switch.
- Sign-in introduces Syncy and opens the demo workspace. No password, account creation, or real authentication is implied.
- Overview uses a slim, unboxed metric strip above a weekly schedule preview, priority tasks, a daily agenda, and a narrow Syncy panel. The old large hero and statistic cards have been removed. Its category filters, week navigation, task status changes, and links to event editors are functional.
- Tasks supports creation, filters, search, and direct status changes; mobile rows become labelled cards.
- Meetings & schedule offers a mini calendar, category filters, day/week/month views, period navigation, a daily agenda, and event creation/editing/deletion. Overlapping events share available width. Calendar times are MYT, 07:00–22:00. Google Calendar is not connected.
- Budget supports demo expenses and totals.
- Assistant previews Syncy's expressions, rule-based project signals, and a manual submission checklist.

## Motion and accessibility

Motion uses short opacity and transform transitions for page changes, buttons, and small surfaces. Shadows provide hover feedback. The five keyed card elements move between scattered positions and a responsive workspace grid using transform-only Web Animations. Their interaction state survives arrangement and replay. Keyboard activation transfers focus to the workspace heading; reduced-motion users get an immediate layout change. Resize and unmount cancel outstanding animations. Gradient artwork and glass blurs remain static; there is no animation library or scroll animation loop. Global reduced-motion rules stop transitions and animations, including Syncy. Forms have labels, native selects retain keyboard behaviour, dialogs use native focus trapping and Escape dismissal, and focus indicators remain visible.

The workspace switches to a mobile drawer below 760px. Calendar Day view fits narrow screens; Week view preserves readable columns through internal horizontal scrolling. The calendar sidebar hides below 1150px while the main view controls stay available.

## Mascot and demo boundaries

Syncy uses the original illustrated SVG artwork in src/components/Syncy.vue across welcome, sign-in, overview, assistant, and the compact launcher. Otter.vue adapts the existing states, mapping sleeping to resting. Facial expressions, pebble colours, and scoped SVG animations communicate project state. Clicking Syncy replays its reaction. Reduced-motion preferences disable animations.

People, tasks, meetings, and expenses are fictional. Reference date: 2026-12-01. Edits reset on reload. Demo sign-in stores only a tab-scoped session flag; it is not a security boundary. No live AI, external integration, or persistent storage is claimed.
