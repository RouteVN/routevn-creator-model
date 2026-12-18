# RouteVN Creator Model

Shared RouteVN domain model package.

Repo rules and contribution expectations are in
[GUIDELINES.md](./GUIDELINES.md).

Schema compatibility maintenance rules are in
[docs/schema-compatibility.md](./docs/schema-compatibility.md).

This repo is intended to be the single source of truth for:

- state validation
- command payload validation
- state-aware command preconditions
- command-to-state reduction

It is intentionally **not** responsible for:

- Insieme transport
- Insieme storage
- partition routing
- actors, tokens, client timestamps

Those stay in the client and server repos.

## Public API

```js
SCHEMA_VERSION;

validateState({ state });

validatePayload({ type, payload });

validateAgainstState({
  state,
  command: { type, payload },
});

processCommand({
  state,
  command: { type, payload },
});

replayCommands({
  state,
  commands: [{ type, payload }],
});
```

`SCHEMA_VERSION` is the exported schema version constant for persisted command
compatibility.

Validation functions return:

```js
{
  valid: true;
}
```

or:

```js
{
  valid: false,
  error: {
    kind: "state" | "payload" | "precondition" | "invariant",
    code: "payload_validation_failed",
    message: "payload.data.foo is not allowed",
    path: "payload.data.foo", // only when available
    details: {}, // only when available
  },
}
```

`processCommand()` returns:

```js
{ valid: true, state: nextState }
```

`replayCommands()` returns the same result shape while applying a trusted
command tape against a single working state clone. It is intended for batch
history reconstruction paths such as offline repository boot/import replay,
where validating the full state before and after every individual command is
needlessly expensive.

Design rules:

- no classes
- pure functions whenever possible
- command payload shape is validated separately from state-aware preconditions
- `SCHEMA_VERSION` is the source of truth for persisted command schema versioning
- `SCHEMA_VERSION` must stay aligned with the minor version from `package.json`
- patch releases must not change persisted schema compatibility
- `bun run test:compat` is the required compatibility gate for model changes
- `processCommand()` is the authoritative state transition
- `replayCommands()` is the fast batch replay path for trusted command tapes
- model state should contain project-owned runtime data only
- app-owned metadata like project id, name, and description should stay out of
  this package
- `project` may start empty; fields like `resolution` are optional until the
  model starts owning them
- random ids across RouteVN should use `nanoid` with the RouteVN base58 variant;
  deterministic derived tokens such as partition hashes are a separate case

## Animation Camera Tracks

Animation resources may explicitly group synchronized position and scale tracks
with `cameraTracks: ["update"]`, or `["prev", "next"]` for transitions.
Each listed side must contain `x`, `y`, `scaleX`, and `scaleY` keyframe
tracks with matching timing/easing and start-value presence, absolute values,
and positive scales. Track initial values are optional; they must be numeric
on all four tracks or omitted from all four to use the target's existing pose.
Translation tracks cannot coexist with Camera on the same side.

This authoring marker does not alter the runtime animation format. Existing
animations without the marker remain separate tracks; no grouping is inferred.
An update may use `cameraTracks: []` to remove grouping. Updates to animation
data are validated with the resource's retained grouping unless it is replaced
in the same command.

## Font Weight Metadata

Font resources may store extracted weight capabilities in three flat fields:

```js
{
  minWeight: 100,
  defaultWeight: 400,
  maxWeight: 900,
}
```

The fields are optional for compatibility with existing font resources. When
one is present, all three are required and must satisfy
`1 <= minWeight <= defaultWeight <= maxWeight <= 1000`. Static fonts store the
same value in all three fields; variable fonts store their `fvar` `wght` axis
range and default.

## Text Style Font References

`textStyle.fontId` accepts either one font ID or a non-empty array of unique
font IDs. Both forms are persisted as supplied, and every ID must reference an
existing non-folder font:

```js
{
  fontId: "font-primary";
}
{
  fontId: ["font-primary", "font-fallback"];
}
```

## Computed Variables

Variables support read-only computed definitions for `string`, `number`,
`boolean`, and `object` results. The presence of `computed` is the source
discriminator; computed variables omit stored `scope`, `default`, and `value`
fields:

```js
{
  id: "hpPercent",
  type: "variable",
  variableType: "number",
  name: "HP Percent",
  computed: {
    expr: {
      round: [
        {
          mul: [
            {
              div: [
                { var: "variables.hp" },
                { var: "variables.maxHp" },
              ],
            },
            100,
          ],
        },
      ],
    },
  },
}
```

Computed definitions may use a simple `expr` or literal `value`, or ordered
`branches` with an explicit `default`. Validation enforces the Route Engine
operator grammar, result types, concrete `variables.*`/`runtime.*` paths,
declared variable references, and an acyclic computed dependency graph.

Computed definitions may also store examples. Example inputs mirror the
evaluation context, while calculated results remain derived and are not
persisted:

```js
{
  computed: {
    expr: {
      mul: [
        {
          div: [
            { var: "variables.hp" },
            { var: "variables.maxHp" },
          ],
        },
        100,
      ],
    },
    examples: [
      {
        id: "example-low-health",
        name: "Low health",
        input: {
          variables: {
            hp: 40,
            maxHp: 80,
          },
        },
      },
    ],
  },
}
```

## Spritesheet Frame Sources

Schema 20 adds an optional `frameSource` to spritesheets. It records the frame
pictures a spritesheet was built from, so an editor can reopen the frames and
rebuild the sheet image and atlas from them:

```js
{
  frameSource: {
    frameWidth: 64,
    frameHeight: 64,
    frames: [
      { fileId: "file-walk-1" },
      { fileId: "file-walk-2" },
      { fileId: "file-walk-1" },
    ],
  },
}
```

`frameWidth` and `frameHeight` are integers of at least 1. `frames` is a
non-empty array, and `frames[i]` is the picture for atlas frame `i`, the index
that `animations.<name>.frames` use. Each `fileId` must reference an existing
non-folder file, and the same file may appear more than once. No other keys
are allowed. `fileId`, `jsonData`, and `animations` stay what the runtime
plays; `frameSource` is source data only. Folders cannot have it.

While a spritesheet has `frameSource`, every animation frame index must be less
than the number of `frames`, and a file a frame uses cannot be deleted. A
`spritesheet.update` that changes `fileId` or `jsonData` must also send
`frameSource`, either the frames of the new sheet or `null` to remove them, so
the frames and the sheet stay in step:

```text
payload.data.frameSource must be provided, or null to clear it, when payload.data.fileId or payload.data.jsonData changes a spritesheet that has frameSource
```

## Empty Spritesheets

Schema 20 also makes a spritesheet's `fileId` optional, so a spritesheet can
exist before it has a sheet image. An empty spritesheet has no `fileId` and
uses `{}` for the still required `jsonData` and `animations`:

```js
{
  type: "spritesheet",
  name: "Hero Walk",
  jsonData: {},
  animations: {},
}
```

A later `spritesheet.update` adds the sheet by sending `fileId`, `jsonData`,
`animations`, and, for a sheet built from frame pictures, `frameSource`
together. When `fileId` is present it must be a non-empty string that
references an existing non-folder file. Once set, `fileId` cannot be removed:
`spritesheet.update` rejects `null` for it.

## Video Layout Elements

Schema 19 adds the `video` layout element. Its required `videoId` references an
existing non-folder video. Optional `loop` is a boolean, and optional `volume`
is a finite number from 0 to 100 inclusive. Referenced videos cannot be deleted
while a layout element uses them. These fields are only allowed on `video`
elements.

## Text Writing Mode And Direction

Schema 21 (from 1.21.1) lets text layout and control elements set
`writingMode` to `horizontal-tb`, `vertical-rl` or `vertical-lr`, and
`direction` to `ltr` or `rtl`. Vertical text uses `height` as its column
length. Both fields are only allowed on text elements, and `direction` on
containers and sliders still takes `absolute`, `horizontal` or `vertical`.

## Container Reading Direction

Schema 22 lets container layout and control elements set `readingDirection`
to `ltr` or `rtl`. A right-to-left container starts its children at the right
edge: a horizontal row runs leftwards, and a vertical column lines its
children up on the right. Route Graphics ignores it for containers whose
`direction` is `absolute`. The field is only allowed on container elements,
not on folders or other element types.

## Character Scale

Schema 23 lets a character set `scaleX` and `scaleY`, so sprites uploaded at
a different size from the rest of the cast can share its transforms:

```js
{
  id: "character-hero",
  type: "character",
  name: "Hero",
  scaleX: 0.5, // optional
  scaleY: 0.5, // optional
  sprites: { items: {}, tree: [] },
}
```

Each is a finite number greater than 0, and a character without one is shown
at the size of its sprites on that axis. `character.create` takes the same
fields, and `character.update` takes a number to set one or `null` to remove
it. Character folders cannot have a scale.

Route Engine 1.57.0 reads the same two fields from the character resource. It
resizes the character's sprites before the transform applies, so the scale
multiplies with the transform's own scale. A dialogue portrait is scaled by
the character named in the line's `dialogue.character.sprite.characterId`;
line actions are stored as given, so that field needs no model support.

## Image, Video, Spritesheet And Sprite Scale

Schema 23 (from 1.23.1) lets an image, video, spritesheet or character sprite
set `scaleX` and `scaleY` too, so a file uploaded larger or smaller than the
stage is shown at the right size without transforms of its own:

```js
{
  id: "image-classroom",
  type: "image",
  name: "Classroom",
  fileId: "file-classroom",
  width: 3840,
  height: 2160,
  scaleX: 0.5, // optional
  scaleY: 0.5, // optional
}
```

Each is a finite number greater than 0, as on a character. `image.create`,
`video.create`, `spritesheet.create`, `character.sprite.create` and the sprites
of `character.create` take the same fields, and `image.update`,
`video.update`, `spritesheet.update` and `character.sprite.update` take a
number to set one or `null` to remove it. Folders cannot have a scale.

Route Engine 1.58.0 reads the same two fields from image, video and
spritesheet resources, and resizes them from their `width` and `height` before
the transform applies. A character sprite reaches Route Engine as an image
resource, so its scale multiplies with its character's scale.

## Asset Packs

Schema 18 adds the `assetPacks` collection. A project can hold several asset
packs, each a named selection of folders from other resource collections. Like
the other collections it owns `items` and `tree`; its items are folders,
`{ id, type: "folder", name, description? }`, which can contain packs and
other folders, and packs:

```js
{
  id: "starter-pack",
  type: "assetPack",
  name: "Starter Pack",
  description: "Art and audio for the opening chapter", // optional
  tagIds: ["tag-chapter"], // optional
  resources: [
    { resourceType: "images", folderIds: ["folder-cg", "folder-bg"] },
    { resourceType: "sounds", folderIds: ["folder-bgm"] },
  ],
}
```

`resources` lists, for each resource collection the pack takes folders from,
the ids of those folders. Each `resourceType` is one of `images`, `sounds`,
`videos`, `characters`, `transforms`, `animations`, `audioEffects`,
`particles`, `spritesheets`, `colors`, `fonts`, `textStyles`, `layouts`,
`variables`, or `controls`, and appears at most once. The order of the entries
is the author's and is kept. `folderIds` is a non-empty array of unique ids,
also in the author's order. A pack with nothing picked has `resources: []`.

Every id in `folderIds` must name an item of type `folder` in the collection
its `resourceType` names, at any depth in that collection's tree, the way a
text style's `fontId` must name a font. Commands that write folder ids check
them as a precondition:

```text
payload.data.folderIds[0] must reference an existing folder in 'images'
```

The state invariant checks them too, so `validateState` rejects a pack that
lists a missing folder or an item that is not a folder, and `processCommand`
rejects a command that would leave one. As with a text style's font,
`validateAgainstState` does not apply the command, so it does not report this.
Deleting a folder a pack lists, or a folder that
contains one, fails until the pack no longer lists it:

```js
{
  valid: false,
  error: {
    kind: "invariant",
    code: "invariant_validation_failed",
    message:
      "assetPack.resources.folderIds must reference an existing folder in the resourceType collection",
    details: {
      assetPackId: "starter-pack",
      assetPackName: "Starter Pack",
      resourceType: "images",
      folderId: "folder-cg",
    },
  },
}
```

Moving a folder within its collection does not change any pack.

Packs have tags like colors: the `assetPacks` tag scope holds them, `tagIds`
is optional on packs and must reference tags in that scope, and deleting a tag
removes it from every pack. Folders have no `tagIds`. A state saved before
schema 18 gets an empty `tags.assetPacks` scope, and an empty `assetPacks`
collection, when the model normalizes or processes it; `project.create` does
the same for a new project.

Packs and folders use the same payload shapes as `color.*`. A pack's resources
are changed with the `assetPack.resource.*` commands, the way a character's
sprites are changed with `character.sprite.*`:

```js
// assetPack.create: data is a pack or { type: "folder", name, description? };
// a pack's resources are optional and default to []
{
  assetPackId: "starter-pack",
  parentId: "folder-packs", // optional, as are index or position/positionTargetId
  position: "before",
  positionTargetId: "audio-pack",
  data: {
    type: "assetPack",
    name: "Starter Pack",
    description: "Art and audio for the opening chapter",
    tagIds: ["tag-chapter"],
    resources: [{ resourceType: "images", folderIds: ["folder-cg"] }],
  },
}

// assetPack.update: any of name, description, tagIds; folders take name and
// description only. An empty tagIds removes the pack's tags.
{ assetPackId: "starter-pack", data: { name: "Opening Pack", tagIds: [] } }

// assetPack.delete: deletes each item and everything inside it
{ assetPackIds: ["folder-packs"] }

// assetPack.move
{ assetPackId: "starter-pack", parentId: null, position: "first" }

// assetPack.resource.create: adds a resource type the pack does not have yet,
// last unless index or position/positionTargetResourceType place it
{
  assetPackId: "starter-pack",
  resourceType: "videos",
  data: { folderIds: ["folder-op"] },
  position: "after",
  positionTargetResourceType: "images",
}

// assetPack.resource.update: replaces the folders of a type the pack has and
// keeps its place; to remove the type, delete it
{
  assetPackId: "starter-pack",
  resourceType: "images",
  data: { folderIds: ["folder-bg", "folder-cg"] },
}

// assetPack.resource.delete: removes types the pack has
{ assetPackId: "starter-pack", resourceTypes: ["sounds", "videos"] }

// assetPack.resource.move: index or position is required
{ assetPackId: "starter-pack", resourceType: "sounds", position: "first" }
{
  assetPackId: "starter-pack",
  resourceType: "sounds",
  position: "before",
  positionTargetResourceType: "images",
}
```

Resource placement follows the tree placement fields, with
`positionTargetResourceType` in place of `positionTargetId`: `index` and
`position` cannot be combined, `position` is `first`, `last`, `before`, or
`after`, and `before` and `after` need a `positionTargetResourceType` that the
pack has and that is not the type being placed. An `index` past the end places
the type last.

## File Structure

```text
src/
  index.js
  errors.js
  helpers.js
  model.js
tests/
  model-api.test.js
  command-direct-coverage.test.js
  project.create.spec.yaml
  story-and-scenes.spec.yaml
  scenes-advanced.spec.yaml
  sections-and-lines.spec.yaml
  images.spec.yaml
  sounds-and-videos.spec.yaml
  animations.spec.yaml
  audio-effects.test.js
  audio-effects-drift.test.js
  asset-packs.test.js
  asset-packs.spec.yaml
  fonts-and-colors.spec.yaml
  transforms-variables-textstyles.spec.yaml
  characters-and-layouts.spec.yaml
  state-validation.spec.yaml
  animations-drift.test.js
  command-sequences.test.js
```

## How This Maps To The Current Client Repo

Current RouteVN files:

- `src/internal/project/commands.js`
- `src/internal/project/state.js`

should map into this package like this:

- `src/errors.js`
  - internal domain error factories
- `src/helpers.js`
  - tiny pure shared helpers
- `src/model.js`
  - state validation
  - invariants
  - command definitions
  - payload validation
  - state-aware validation
  - reduction
- `src/index.js`
  - public exports only

`projection.js` should stay in the app repos for now. It is downstream of the
domain model and is still tied to current app/repository needs.

## Intended Usage

Client:

1. validate payload before submit when useful
2. optionally run `processCommand()` for optimistic apply
3. send to Insieme transport

Server:

1. validate payload at submit boundary
2. validate against current state before commit
3. commit event to storage
4. use `processCommand()` for authoritative projection

## Testing

This repo uses Bun + Vitest + Puty.

- runner: `bunx vitest run`
- package script: `bun run test`
- benchmark script: `bun run bench`
- YAML specs live in `tests/**/*.spec.yaml`
- JS sequence tests live in `tests/**/*.test.js`

There are 2 test styles:

1. Command contract specs
   - treat commands as pure functions
   - validate one call at a time
   - assert exact input/output or expected invalid result
   - include a direct command coverage matrix for the full public registry
   - examples:
     - [tests/command-direct-coverage.test.js](./tests/command-direct-coverage.test.js)
     - [tests/project.create.spec.yaml](./tests/project.create.spec.yaml)
     - [tests/story-and-scenes.spec.yaml](./tests/story-and-scenes.spec.yaml)
     - [tests/state-validation.spec.yaml](./tests/state-validation.spec.yaml)

2. Command sequence tests
   - apply a sequence of commands
   - assert the full state after each step
   - also assert the previous state was not mutated
   - use these for reducer flows that are easier to reason about as a tape
   - example:
     - [tests/command-sequences.test.js](./tests/command-sequences.test.js)

YAML Puty specs use [tests/support/putyApi.js](./tests/support/putyApi.js) as a
small adapter so the declarative `throws:` assertions can stay concise while the
real public API returns `{ valid: ... }` result objects.

Compatibility fixtures live under `tests/compat/schema-<n>/`.

- `payloads/` fixtures are frozen command payload shapes for that schema version
- `states/` fixtures are frozen persisted-state snapshots for that schema version
- `streams/` fixtures are frozen command sequences for that schema version
- current tests must continue to validate/replay every archived compatibility
  fixture from the same or older schema versions
- current schema payload coverage must include `minimal.yaml` and `full.yaml` for
  every public command type

See also:

- [docs/schema-compatibility.md](./docs/schema-compatibility.md)

Current animation update tween properties support either:

- `keyframes`
- `auto: { duration, easing }`

Transition animation `mask` accepts one mask object or a non-empty ordered
array. Each mask may define a non-negative safe-integer `delay` in
milliseconds.

Audio effects are foldered resources stored in `audioEffects.items` and
`audioEffects.tree`. Non-folder items use this wrapper:

```js
{
  id: "crossfade",
  type: "audioEffect",
  name: "Crossfade",
  description: "Fade between two BGM sources",
  tagIds: ["smooth"],
  preview: {
    outgoing: { soundId: "calm-theme" },
    incoming: { soundId: "battle-theme" },
  },
  audioEffect: {
    type: "transition",
    prev: {
      volume: {
        keyframes: [{ value: 0, duration: 600, easing: "easeInOutSine" }],
      },
    },
    next: {
      volume: {
        initialValue: 0,
        keyframes: [{ value: 100, duration: 900, easing: "easeInOutSine" }],
      },
    },
  },
}
```

The optional editor preview uses `outgoing` and `incoming` sound slots for a
transition effect, or a single `target` sound slot for an update effect. Each
slot is an object containing a `soundId`.

`audioEffect.type` is either `transition` or `update`. Transition effects have
at least one property under `prev` or `next`; update effects place properties
under `tween`. Both support only `volume`, `pan`, and `playbackRate`. Each
property has non-empty keyframes and must finish with an absolute numeric
keyframe. A final `tween` or `next` value becomes the persistent BGM property
value after the effect finishes. Absolute volume values are bounded to
`0..100`, pan to `-1..1`, and playback rate to `>= 0`; relative keyframes
represent unbounded numeric deltas and cannot be final.

`textStyle.previewAlign` optionally sets how editors align a text style's
preview text: `left`, `center`, or `right`. It only affects editor previews;
`align` stays the alignment layouts use.

`particle.preview` optionally holds a particle's editor preview settings,
`{ background: { imageId } }`: the image shown behind the effect in its editor
preview and thumbnail. The image must reference an existing image item, not a
folder, and that image cannot be deleted while a particle preview uses it. Send
`preview: {}` in `particle.update` to clear the background.

`transform.preview` optionally holds a transform's editor preview settings,
`{ background, target }`. `background` is `{ imageId }`, the image behind the
target. `target` is what the transform places: an image as `{ imageId }`, or a
character as `{ characterId, sprites }`, where `sprites` holds one
`{ id, resourceId }` per sprite group, the shape scene lines use. Sprites draw
in array order, the first at the bottom. Each image must reference an existing
non-folder image, the character an existing character, and each `resourceId`
one of that character's sprites, of any kind but a folder; none of them can be
deleted while a transform preview uses it. Send `preview: {}` in
`transform.update` to clear both.

Transforms, particles, layouts, controls, and animations can record
`thumbnailSourceHash` next to `thumbnailFileId`: a non-empty string the editor
derives from what it drew for that thumbnail, so it can tell whether the
thumbnail is still current. The model does not interpret it or check it
against the image. It is only accepted together with `thumbnailFileId`, in state
and in each create or update payload. An update keeps it while the thumbnail
stays the same, including when the same `thumbnailFileId` is sent again, and
drops it when a different `thumbnailFileId` comes without a hash or the
thumbnail is removed. A transform's `previewFileId` is captured with its
thumbnail, so a different `previewFileId` sent without a hash drops it too. A
`thumbnailSourceHash` sent as `undefined` counts as not sent, as it is once a
command is serialized. Folders cannot have one.

`project.defaultDialogueAvatarTransformId` optionally references a transform for
new dialogue avatars. Omit it when no default is selected. Set or replace the
reference with `project.set_default_dialogue_avatar_transform` and payload
`{ transformId: "transform-id" }`; clear it with `{ transformId: null }`.
Folders and missing transforms are rejected. Deleting the referenced transform
or its ancestor folder clears the default atomically. Renaming, moving, or
copying transforms leaves the default unchanged. This authoring default does
not rewrite existing dialogue avatar actions.

Stored commands are JSON, which drops keys set to `undefined`, so an update
cannot clear an optional field by setting it to `undefined`. Send `null`
instead for these fields: `strokeColorId` in `textStyle.update` removes a text
style's outline color, `width` or `height` in `spritesheet.update` removes a
spritesheet's default frame size, and `frameSource` in `spritesheet.update`
removes its frame pictures. A `null` value is never stored.

## Current Scope

Currently implemented command types:

- `project.create`
- `project.set_default_dialogue_avatar_transform`

- `story.update`
- `scene.create`
- `scene.update`
- `scene.delete`
- `scene.move`
- `section.create`
- `section.update`
- `section.delete`
- `section.move`
- `line.create`
- `line.update_actions`
- `line.delete`
- `line.move`
- `image.create`
- `image.update`
- `image.delete`
- `image.move`
- `spritesheet.create`
- `spritesheet.update`
- `spritesheet.delete`
- `spritesheet.move`
- `sound.create`
- `sound.update`
- `sound.delete`
- `sound.move`
- `video.create`
- `video.update`
- `video.delete`
- `video.move`
- `animation.create`
- `animation.update`
- `animation.delete`
- `animation.move`
- `audioEffect.create`
- `audioEffect.update`
- `audioEffect.delete`
- `audioEffect.move`
- `font.create`
- `font.update`
- `font.delete`
- `font.move`
- `color.create`
- `color.update`
- `color.delete`
- `color.move`
- `transform.create`
- `transform.update`
- `transform.delete`
- `transform.move`
- `variable.create`
- `variable.update`
- `variable.delete`
- `variable.move`
- `textStyle.create`
- `textStyle.update`
- `textStyle.delete`
- `textStyle.move`
- `character.create`
- `character.update`
- `character.delete`
- `character.move`
- `layout.create`
- `layout.update`
- `layout.delete`
- `layout.move`
- `layout.schema.upgrade`
- `character.sprite.create`
- `character.sprite.update`
- `character.sprite.delete`
- `character.sprite.move`
- `layout.element.create`
- `layout.element.update`
- `layout.element.delete`
- `layout.element.move`
- `control.create`
- `control.update`
- `control.delete`
- `control.move`
- `control.element.create`
- `control.element.update`
- `control.element.delete`
- `control.element.move`
- `assetPack.create`
- `assetPack.update`
- `assetPack.delete`
- `assetPack.move`
- `assetPack.resource.create`
- `assetPack.resource.update`
- `assetPack.resource.delete`
- `assetPack.resource.move`

The rest of the future command surface should be added only when full
validation, preconditions, reducer behavior, and tests are added together.
