# Third-Party Notices for Bot Avatar Engines

`avatarEngines.mjs` bundles two MIT-licensed, zero-dependency open-source avatar engines:

1. **open-bot-avatar** (`DominikScholz/open-bot-avatar`)
   - License: MIT License, Copyright (c) 2026 Dominik Scholz
   - Used for volumetric 5-shell WebGL2 `fluffy` fur, 3D SDF ray-marched `glass`, and `flat` volumetric avatars + curated shapes.

2. **grok-bot-avatar-engine** (`RongleCat/grok-bot-avatar-engine`)
   - License: MIT License, Copyright (c) 2026 RongleCat
   - Used for 3D-projected SVG mesh body shapes with expressive cut-out eyes, gaze tracking, and interactive poke physics.

3. **bloub** (`meowsora/bloub`, `@meowsora/bloub-core`)
   - License: MIT License, Copyright (c) 2026 MeowSora
   - Used via npm (`@meowsora/bloub-core`) for shared-context WebGL 2 `plush` (interactive fur brushing), holographic `sticker`, and LED `matrix` animated avatars, 9 resting personality expressions, and layered one-shot gestures.
   - `packages/tasks-web/src/bots/avatar/eviePlushMaterial.ts` adapts Bloub's MIT plush fur coat, 6-DOF spring brush physics, and stitched-felt shaders via the public `defineMaterial` API to add per-fiber dual-tone character markings and 3D gaze-tracked felt features for Evie's custom plush avatars.
