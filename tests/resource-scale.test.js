import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, test } from "vitest";

import {
  processCommand,
  validateAgainstState,
  validatePayload,
  validateState,
} from "../src/index.js";

// A schema 23 project saved before images, videos, spritesheets and character
// sprites could have a scale. It holds one item and one folder of each.
const loadProject = () =>
  load(
    readFileSync(
      new URL(
        "./compat/schema-23/states/present-optionals-project.yaml",
        import.meta.url,
      ),
      "utf8",
    ),
  ).state;

const KINDS = [
  {
    kind: "image",
    idField: "imageId",
    itemId: "image-rich",
    folderId: "folder-art",
    collection: (state) => state.images,
    statePath: "state.images.items",
    folderMessage: "folder image items cannot update file fields",
  },
  {
    kind: "video",
    idField: "videoId",
    itemId: "video-rich",
    folderId: "folder-video",
    collection: (state) => state.videos,
    statePath: "state.videos.items",
    folderMessage: "folder video items cannot update file fields",
  },
  {
    kind: "spritesheet",
    idField: "spritesheetId",
    itemId: "spritesheet-rich",
    folderId: "folder-spritesheets",
    collection: (state) => state.spritesheets,
    statePath: "state.spritesheets.items",
    folderMessage: "folder spritesheet items cannot update spritesheet fields",
  },
  {
    kind: "character.sprite",
    idField: "spriteId",
    itemId: "sprite-a",
    folderId: "folder-default",
    payload: { characterId: "character-hero" },
    collection: (state) => state.characters.items["character-hero"].sprites,
    statePath: "state.characters.items.character-hero.sprites.items",
    folderMessage: "folder sprite items cannot update image fields",
  },
];

// A command as it is stored and replayed.
const stored = (command) => JSON.parse(JSON.stringify(command));

const apply = (state, command) => {
  const before = structuredClone(state);
  const result = processCommand({ state, command });
  expect(result.error).toBeUndefined();
  expect(result.valid).toBe(true);
  expect(state).toEqual(before);
  expect(validateState({ state: result.state }).valid).toBe(true);
  return result.state;
};

const INVALID_SCALES = [
  0,
  -0.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  "0.5",
  true,
  [],
  {},
];

const SCALE_KEYS = ["scaleX", "scaleY"];

describe.each(KINDS)("$kind scale", (spec) => {
  const { kind, idField, itemId, folderId, collection, statePath } = spec;

  const item = (state, id = itemId) => collection(state).items[id];

  // The data of a new item, taken from the stored one so its files exist.
  const createData = (state, data = {}) => {
    const { id, tagIds, ...fields } = structuredClone(item(state));
    return { ...fields, name: "Scaled", ...data };
  };

  const create = (data, id = "scaled-new") => ({
    type: `${kind}.create`,
    payload: { ...spec.payload, [idField]: id, data },
  });

  const update = (data, id = itemId) => ({
    type: `${kind}.update`,
    payload: { ...spec.payload, [idField]: id, data },
  });

  test("create stores the scale", () => {
    const state = loadProject();
    const data = createData(state, { scaleX: 0.5, scaleY: 0.25 });

    const created = apply(state, create(data));

    expect(item(created, "scaled-new")).toEqual({ id: "scaled-new", ...data });
  });

  test.each([[{ scaleX: 2 }], [{ scaleY: 0.75 }]])(
    "create stores a scale on one axis: %j",
    (scale) => {
      const state = loadProject();
      const data = createData(state, scale);

      const created = apply(state, create(data));

      expect(item(created, "scaled-new")).toEqual({
        id: "scaled-new",
        ...data,
      });
    },
  );

  test("an item created without a scale stores no scale", () => {
    const state = loadProject();

    const created = apply(state, create(createData(state)));

    expect(item(created, "scaled-new")).not.toHaveProperty("scaleX");
    expect(item(created, "scaled-new")).not.toHaveProperty("scaleY");
  });

  test("update sets, changes and removes the scale one axis at a time", () => {
    const unscaled = loadProject();
    const original = item(unscaled);
    expect(original).not.toHaveProperty("scaleX");
    expect(original).not.toHaveProperty("scaleY");

    const scaled = apply(unscaled, update({ scaleX: 0.5, scaleY: 0.5 }));
    expect(item(scaled)).toEqual({ ...original, scaleX: 0.5, scaleY: 0.5 });

    const widened = apply(scaled, update({ scaleX: 0.75 }));
    expect(item(widened)).toEqual({ ...original, scaleX: 0.75, scaleY: 0.5 });

    const renamed = apply(widened, update({ name: "Renamed" }));
    expect(item(renamed)).toEqual({
      ...original,
      name: "Renamed",
      scaleX: 0.75,
      scaleY: 0.5,
    });

    const withoutHeight = apply(renamed, update({ scaleY: null }));
    expect(item(withoutHeight)).toEqual({
      ...original,
      name: "Renamed",
      scaleX: 0.75,
    });

    const withoutScale = apply(withoutHeight, update({ scaleX: null }));
    expect(item(withoutScale)).toEqual({ ...original, name: "Renamed" });
  });

  test("update can change one axis and remove the other together", () => {
    const scaled = apply(loadProject(), update({ scaleX: 0.5, scaleY: 0.5 }));

    const changed = apply(scaled, update({ scaleX: null, scaleY: 2 }));

    expect(item(changed)).not.toHaveProperty("scaleX");
    expect(item(changed).scaleY).toBe(2);
  });

  test("removing the scale of an item that has none changes nothing", () => {
    const before = loadProject();

    const state = apply(before, update({ scaleX: null, scaleY: null }));

    expect(state).toEqual(before);
  });

  test("a scale removed with null stays removed once stored, unlike undefined", () => {
    const scaled = apply(loadProject(), update({ scaleX: 0.5, scaleY: 0.5 }));

    const replayed = apply(
      scaled,
      stored(update({ scaleX: null, scaleY: null })),
    );
    expect(item(replayed)).not.toHaveProperty("scaleX");
    expect(item(replayed)).not.toHaveProperty("scaleY");

    const undefinedClear = stored(
      update({ scaleX: undefined, scaleY: undefined }),
    );
    expect(undefinedClear.payload.data).toEqual({});
    expect(validatePayload(undefinedClear)).toMatchObject({
      valid: false,
      error: {
        message: "payload.data must include at least one updatable field",
      },
    });
  });

  test("a scale of 1 is stored as given", () => {
    const state = apply(loadProject(), update({ scaleX: 1, scaleY: 1 }));

    expect(item(state)).toMatchObject({ scaleX: 1, scaleY: 1 });
  });

  test.each(
    SCALE_KEYS.flatMap((key) =>
      [...INVALID_SCALES, null].map((value) => [key, value]),
    ),
  )("create rejects %s of %j", (key, value) => {
    const result = validatePayload(
      create(createData(loadProject(), { [key]: value })),
    );

    expect(result).toMatchObject({
      valid: false,
      error: {
        code: "payload_validation_failed",
        message: `payload.data.${key} must be a finite number greater than 0 when provided`,
      },
    });
  });

  test.each(
    SCALE_KEYS.flatMap((key) => INVALID_SCALES.map((value) => [key, value])),
  )("update rejects %s of %j", (key, value) => {
    const result = validatePayload(update({ [key]: value }));

    expect(result).toMatchObject({
      valid: false,
      error: {
        code: "payload_validation_failed",
        message: `payload.data.${key} must be a finite number greater than 0 or null`,
      },
    });
  });

  // Without the payload check the command would still fail, but only when the
  // resulting state is validated.
  test.each(SCALE_KEYS)(
    "processCommand rejects a %s of 0 as a payload error and returns no state",
    (key) => {
      const state = loadProject();
      const before = structuredClone(state);

      const result = processCommand({ state, command: update({ [key]: 0 }) });

      expect(result).toMatchObject({
        valid: false,
        error: {
          code: "payload_validation_failed",
          message: `payload.data.${key} must be a finite number greater than 0 or null`,
        },
      });
      expect(result).not.toHaveProperty("state");
      expect(state).toEqual(before);
    },
  );

  test.each(SCALE_KEYS)("create rejects %s on a folder", (key) => {
    const result = validatePayload(
      create({ type: "folder", name: "Folder", [key]: 0.5 }),
    );

    expect(result).toMatchObject({
      valid: false,
      error: {
        code: "payload_validation_failed",
        message: `payload.data.${key} is not allowed`,
      },
    });
  });

  test.each([0.5, null])(
    "update cannot set a folder's scale to %j",
    (scaleX) => {
      const command = update({ scaleX }, folderId);
      expect(validatePayload(command).valid).toBe(true);

      const result = validateAgainstState({ state: loadProject(), command });

      expect(result).toMatchObject({
        valid: false,
        error: {
          code: "precondition_validation_failed",
          message: spec.folderMessage,
        },
      });
    },
  );

  test("validateState accepts an item with a scale on both axes or one", () => {
    const state = loadProject();
    item(state).scaleX = 0.5;
    item(state).scaleY = 1.5;
    expect(validateState({ state })).toMatchObject({ valid: true });

    delete item(state).scaleX;
    expect(validateState({ state })).toMatchObject({ valid: true });
  });

  test.each(
    SCALE_KEYS.flatMap((key) =>
      [0, -1, "0.5", null, true].map((value) => [key, value]),
    ),
  )("validateState rejects an item %s of %j", (key, value) => {
    const state = loadProject();
    item(state)[key] = value;

    expect(validateState({ state })).toMatchObject({
      valid: false,
      error: {
        code: "state_validation_failed",
        message: `${statePath}.${itemId}.${key} must be a finite number greater than 0 when provided`,
      },
    });
  });

  test.each(SCALE_KEYS)("validateState rejects %s on a folder", (key) => {
    const state = loadProject();
    item(state, folderId)[key] = 0.5;

    expect(validateState({ state })).toMatchObject({
      valid: false,
      error: {
        code: "state_validation_failed",
        message: `${statePath}.${folderId}.${key} is not allowed`,
      },
    });
  });
});

describe("character.create sprites", () => {
  const createCharacter = (sprite) => ({
    type: "character.create",
    payload: {
      characterId: "character-scaled",
      data: {
        type: "character",
        name: "Scaled",
        scaleX: 0.5,
        sprites: {
          items: {
            "sprite-scaled": {
              id: "sprite-scaled",
              type: "image",
              name: "Smile",
              fileId: "file-smile",
              ...sprite,
            },
          },
          tree: [{ id: "sprite-scaled", children: [] }],
        },
      },
    },
  });

  test("a character created with its sprites keeps each sprite's scale", () => {
    const state = apply(
      loadProject(),
      createCharacter({ scaleX: 2, scaleY: 0.5 }),
    );

    const character = state.characters.items["character-scaled"];
    expect(character.scaleX).toBe(0.5);
    expect(character.sprites.items["sprite-scaled"]).toEqual({
      id: "sprite-scaled",
      type: "image",
      name: "Smile",
      fileId: "file-smile",
      scaleX: 2,
      scaleY: 0.5,
    });
  });

  test("a sprite scale that is not greater than 0 is rejected", () => {
    expect(validatePayload(createCharacter({ scaleY: 0 }))).toMatchObject({
      valid: false,
      error: {
        code: "payload_validation_failed",
        message:
          "payload.data.sprites.items.sprite-scaled.scaleY must be a finite number greater than 0 when provided",
      },
    });
  });
});
