# Syncy 3D-style artwork

- Tool: built-in image generation (no CLI/API fallback).
- Project asset: `public/assets/syncy-3d.png` (transparent PNG, about 1.45 MB).
- Runtime component: `src/components/Syncy3D.vue` via `Otter.vue`.
- One shared image is used on welcome, sign-in, overview, assistant, and the compact assistant launcher. CSS provides hover/tap feedback and a small state badge. This is a rendered illustration, not a live 3D model.
- The original editable SVG remains in `src/components/Syncy.vue`.

## Final generation prompt

Use case: stylized-concept. Asset type: production transparent website mascot cutout for GroupSync. Create Syncy, a friendly small otter rendered as an expensive, beautifully art-directed 3D character, full body seated in a relaxed upright pose, facing nearly front with slight natural three-quarter depth. Large rounded head, tiny rounded ears, plump small body, little paws cradling a polished pale sky-blue pebble with a simple white circular sync-arrow emblem. Curled otter tail visible at the side, cream rounded muzzle/cheeks and belly, tiny navy oval nose, subtle warm smile, simple expressive dark eyes with restrained glossy catchlights. Soft dusty periwinkle-blue body, ivory cream features; soft-touch ceramic/vinyl material, smooth rounded volumes, no fur detail, no black outlines, no flat vector look. Sophisticated softbox lighting from upper left, gentle ambient occlusion, subtle cool rim light, tactile soft satin material. Calm welcoming personality suitable for a minimal sky-blue glass website, premium product render quality. Center the complete mascot in a square composition with close framing and comfortable transparent margin, no crop. Genuine transparent background, very subtle contact shadow only immediately beneath character. No scenery, platform, text, typography, watermark, props except the pebble. Single character only.
