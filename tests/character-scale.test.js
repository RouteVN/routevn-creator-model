import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { expect, test } from "vitest";

import {
  processCommand,
  validateAgainstState,
  validatePayload,
  validateState,
} from "../src/index.js";
import { createEmptyTestState } from "./support/createEmptyTestState.js";

const emptySprites = () => ({ items: {}, tree: [] });

const createCharacter = (data = {}, characterId = "character-hero") => ({
  type: "character.create",
  payload: {
    characterId,
    data: { type: "character", name: "Hero", ...data },
  },
});

const updateCharacter = (data, characterId = "character-hero") => ({
  type: "character.update",
  payload: { characterId, data },
});

// A command as it is stored and replayed.
const stored = (command) => JSON.parse(JSON.stringify(command));

const apply = (state, command) => {
  const before = structuredClone(state);
  const result = processCommand({ state, command });
  expect(result.valid).toBe(true);
  expect(state).toEqual(before);
  expect(validateState({ state: result.state }).valid).toBe(true);
  return result.state;
};

const hero = (state) => state.characters.items["character-hero"];

const stateWithHero = (fields = {}) => {
  const state = createEmptyTestState();
  state.characters.items["character-hero"] = {
    id: "character-hero",
    type: "character",
    name: "Hero",
    ...fields,
    sprites: emptySprites(),
  };
  state.characters.tree.push({ id: "character-hero", children: [] });
  return state;
};

const stateWithFolder = () => {
  const state = createEmptyTestState();
  state.characters.items["folder-cast"] = {
    id: "folder-cast",
    type: "folder",
    name: "Cast",
  };
  state.characters.tree.push({ id: "folder-cast", children: [] });
  return state;
};

test("character.create stores the scale of a character", () => {
  const state = apply(
    createEmptyTestState(),
    createCharacter({ scaleX: 0.5, scaleY: 0.25 }),
  );

  expect(hero(state)).toEqual({
    id: "character-hero",
    type: "character",
    name: "Hero",
    scaleX: 0.5,
    scaleY: 0.25,
    sprites: emptySprites(),
  });
});

test.each([
  [{ scaleX: 2 }, { scaleX: 2 }],
  [{ scaleY: 0.75 }, { scaleY: 0.75 }],
])("character.create stores a scale on one axis: %j", (data, expected) => {
  const state = apply(createEmptyTestState(), createCharacter(data));

  expect(hero(state)).toEqual({
    id: "character-hero",
    type: "character",
    name: "Hero",
    ...expected,
    sprites: emptySprites(),
  });
});

test("a character created without a scale stores no scale", () => {
  const state = apply(createEmptyTestState(), createCharacter());

  expect(hero(state)).toEqual({
    id: "character-hero",
    type: "character",
    name: "Hero",
    sprites: emptySprites(),
  });
});

test("character.update sets, changes and removes the scale one axis at a time", () => {
  const unscaled = stateWithHero({ description: "Lead actor" });
  const expected = {
    id: "character-hero",
    type: "character",
    name: "Hero",
    description: "Lead actor",
    sprites: emptySprites(),
  };

  const scaled = apply(unscaled, updateCharacter({ scaleX: 0.5, scaleY: 0.5 }));
  expect(hero(scaled)).toEqual({ ...expected, scaleX: 0.5, scaleY: 0.5 });

  const widened = apply(scaled, updateCharacter({ scaleX: 0.75 }));
  expect(hero(widened)).toEqual({ ...expected, scaleX: 0.75, scaleY: 0.5 });

  const renamed = apply(widened, updateCharacter({ name: "Heroine" }));
  expect(hero(renamed)).toEqual({
    ...expected,
    name: "Heroine",
    scaleX: 0.75,
    scaleY: 0.5,
  });

  const withoutHeight = apply(renamed, updateCharacter({ scaleY: null }));
  expect(hero(withoutHeight)).toEqual({
    ...expected,
    name: "Heroine",
    scaleX: 0.75,
  });

  const withoutScale = apply(withoutHeight, updateCharacter({ scaleX: null }));
  expect(hero(withoutScale)).toEqual({ ...expected, name: "Heroine" });
});

test("character.update can change one axis and remove the other together", () => {
  const state = apply(
    stateWithHero({ scaleX: 0.5, scaleY: 0.5 }),
    updateCharacter({ scaleX: null, scaleY: 2 }),
  );

  expect(hero(state)).toEqual({
    id: "character-hero",
    type: "character",
    name: "Hero",
    scaleY: 2,
    sprites: emptySprites(),
  });
});

test("removing the scale of a character that has none changes nothing", () => {
  const before = stateWithHero();
  const state = apply(before, updateCharacter({ scaleX: null, scaleY: null }));

  expect(state).toEqual(before);
});

test("a scale removed with null stays removed once stored, unlike undefined", () => {
  const replayed = apply(
    stateWithHero({ scaleX: 0.5, scaleY: 0.5 }),
    stored(updateCharacter({ scaleX: null, scaleY: null })),
  );
  expect(hero(replayed)).not.toHaveProperty("scaleX");
  expect(hero(replayed)).not.toHaveProperty("scaleY");

  const undefinedClear = stored(
    updateCharacter({ scaleX: undefined, scaleY: undefined }),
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
  const state = apply(
    stateWithHero(),
    updateCharacter({ scaleX: 1, scaleY: 1 }),
  );

  expect(hero(state)).toMatchObject({ scaleX: 1, scaleY: 1 });
});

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

test.each(
  ["scaleX", "scaleY"].flatMap((key) =>
    [...INVALID_SCALES, null].map((value) => [key, value]),
  ),
)("character.create rejects %s of %j", (key, value) => {
  const result = validatePayload(createCharacter({ [key]: value }));

  expect(result).toMatchObject({
    valid: false,
    error: {
      code: "payload_validation_failed",
      message: `payload.data.${key} must be a finite number greater than 0 when provided`,
    },
  });
});

test.each(
  ["scaleX", "scaleY"].flatMap((key) =>
    INVALID_SCALES.map((value) => [key, value]),
  ),
)("character.update rejects %s of %j", (key, value) => {
  const result = validatePayload(updateCharacter({ [key]: value }));

  expect(result).toMatchObject({
    valid: false,
    error: {
      code: "payload_validation_failed",
      message: `payload.data.${key} must be a finite number greater than 0 or null`,
    },
  });
});

// The payload check has to reject it: without that check the command would
// still fail, but only when the resulting state is validated.
test.each(["scaleX", "scaleY"])(
  "processCommand rejects a %s of 0 as a payload error and returns no state",
  (key) => {
    const state = stateWithHero({ scaleX: 0.5, scaleY: 0.5 });
    const before = structuredClone(state);

    const result = processCommand({
      state,
      command: updateCharacter({ [key]: 0 }),
    });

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

test.each(["scaleX", "scaleY"])(
  "character.create rejects %s on a folder",
  (key) => {
    const result = validatePayload({
      type: "character.create",
      payload: {
        characterId: "folder-cast",
        data: { type: "folder", name: "Cast", [key]: 0.5 },
      },
    });

    expect(result).toMatchObject({
      valid: false,
      error: {
        code: "payload_validation_failed",
        message: `payload.data.${key} is not allowed`,
      },
    });
  },
);

test.each([0.5, null])(
  "character.update cannot set a folder's scale to %j",
  (scaleX) => {
    const command = updateCharacter({ scaleX }, "folder-cast");
    expect(validatePayload(command).valid).toBe(true);

    const result = validateAgainstState({ state: stateWithFolder(), command });

    expect(result).toMatchObject({
      valid: false,
      error: {
        code: "precondition_validation_failed",
        message: "folder character items cannot update character fields",
      },
    });
  },
);

test("validateState accepts characters with and without a scale", () => {
  const state = stateWithHero({ scaleX: 0.5, scaleY: 1.5 });
  state.characters.items["character-rival"] = {
    id: "character-rival",
    type: "character",
    name: "Rival",
    scaleY: 2,
    sprites: emptySprites(),
  };
  state.characters.items["character-extra"] = {
    id: "character-extra",
    type: "character",
    name: "Extra",
    sprites: emptySprites(),
  };
  state.characters.tree.push(
    { id: "character-rival", children: [] },
    { id: "character-extra", children: [] },
  );

  expect(validateState({ state })).toMatchObject({ valid: true });
});

test.each(
  ["scaleX", "scaleY"].flatMap((key) =>
    [0, -1, "0.5", null, true].map((value) => [key, value]),
  ),
)("validateState rejects a character %s of %j", (key, value) => {
  const result = validateState({ state: stateWithHero({ [key]: value }) });

  expect(result).toMatchObject({
    valid: false,
    error: {
      code: "state_validation_failed",
      message: `state.characters.items.character-hero.${key} must be a finite number greater than 0 when provided`,
    },
  });
});

test.each(["scaleX", "scaleY"])(
  "validateState rejects %s on a character folder",
  (key) => {
    const state = stateWithFolder();
    state.characters.items["folder-cast"][key] = 0.5;

    expect(validateState({ state })).toMatchObject({
      valid: false,
      error: {
        code: "state_validation_failed",
        message: `state.characters.items.folder-cast.${key} is not allowed`,
      },
    });
  },
);

test("a schema 22 project still validates and takes a character scale", () => {
  const { state } = load(
    readFileSync(
      new URL(
        "./compat/schema-22/states/present-optionals-project.yaml",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  expect(validateState({ state }).valid).toBe(true);

  const [characterId, character] = Object.entries(state.characters.items).find(
    ([, item]) => item.type === "character",
  );
  expect(character).not.toHaveProperty("scaleX");
  expect(character).not.toHaveProperty("scaleY");

  const scaled = apply(
    state,
    updateCharacter({ scaleX: 0.5, scaleY: 0.5 }, characterId),
  );
  expect(scaled.characters.items[characterId]).toEqual({
    ...character,
    scaleX: 0.5,
    scaleY: 0.5,
  });
});
