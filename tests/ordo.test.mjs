import assert from "node:assert/strict";
import test from "node:test";
import {
  calculatePePerTurnLimit,
  calculateRitualDT,
  calculateSkillBonus,
  calculateStatusMaximos,
} from "../js/rules.js";
import { rollTest } from "../js/dice.js";

const baseSheet = {
  classId: "combatente",
  nex: 5,
  attributes: { VIG: 1, PRE: 1 },
  skills: {},
};

test("calcula PV, PE e SAN por classe e NEX", async (t) => {
  const expected = {
    combatente: {
      5: { pvMax: 21, peMax: 3, sanMax: 12 },
      15: { pvMax: 31, peMax: 9, sanMax: 18 },
      99: { pvMax: 116, peMax: 60, sanMax: 69 },
    },
    especialista: {
      5: { pvMax: 17, peMax: 4, sanMax: 16 },
      15: { pvMax: 25, peMax: 12, sanMax: 24 },
      99: { pvMax: 93, peMax: 80, sanMax: 92 },
    },
    ocultista: {
      5: { pvMax: 13, peMax: 5, sanMax: 20 },
      15: { pvMax: 19, peMax: 15, sanMax: 30 },
      99: { pvMax: 70, peMax: 100, sanMax: 115 },
    },
  };

  for (const [classId, levels] of Object.entries(expected)) {
    for (const [nex, maxima] of Object.entries(levels)) {
      await t.test(`${classId}, NEX ${nex}%`, () => {
        assert.deepEqual(
          calculateStatusMaximos({
            ...baseSheet,
            classId,
            nex: Number(nex),
          }),
          maxima,
        );
      });
    }
  }
});

test("recalcula VIG e PRE retroativamente e soma bônus extras", () => {
  const initial = calculateStatusMaximos({
    ...baseSheet,
    nex: 15,
  });
  const higherVigor = calculateStatusMaximos({
    ...baseSheet,
    nex: 15,
    attributes: { VIG: 4, PRE: 1 },
  });
  const higherPresence = calculateStatusMaximos({
    ...baseSheet,
    nex: 15,
    attributes: { VIG: 1, PRE: 3 },
  });
  const withBonuses = calculateStatusMaximos({
    ...baseSheet,
    nex: 15,
    bonuses: { pvBonus: 5, peBonus: 2, sanBonus: 7 },
  });

  assert.deepEqual(initial, { pvMax: 31, peMax: 9, sanMax: 18 });
  assert.deepEqual(higherVigor, { pvMax: 40, peMax: 9, sanMax: 18 });
  assert.deepEqual(higherPresence, { pvMax: 31, peMax: 15, sanMax: 18 });
  assert.deepEqual(withBonuses, { pvMax: 36, peMax: 11, sanMax: 25 });
});

test("calcula limite de PE por turno e DT de ritual", () => {
  const sheet = {
    ...baseSheet,
    nex: 17,
    attributes: { PRE: 3 },
  };

  assert.equal(calculatePePerTurnLimit(sheet), 4);
  assert.equal(calculateRitualDT(sheet), 17);
  assert.equal(calculateRitualDT(sheet, 2), 19);
});

test("soma treinamento e outros bônus da perícia", () => {
  const sheet = {
    ...baseSheet,
    skills: {
      fortitude: { training: "trained", otherBonus: 3 },
    },
  };

  assert.equal(calculateSkillBonus(sheet, "fortitude"), 8);
});

test("rolagem com atributo positivo escolhe o maior e identifica 20 natural", () => {
  const rolls = [0, 0.999, 0.5];
  const result = rollTest(3, 4, () => rolls.shift());

  assert.deepEqual(result, {
    rolls: [1, 20, 11],
    selectedDie: 20,
    bonus: 4,
    total: 24,
    natural20: true,
  });
});

test("atributo zero rola dois dados, escolhe o menor e aplica o bônus", () => {
  const rolls = [0.999, 0.1];
  const result = rollTest(0, -2, () => rolls.shift());

  assert.deepEqual(result, {
    rolls: [20, 3],
    selectedDie: 3,
    bonus: -2,
    total: 1,
    natural20: false,
  });
});

test("state.js migra, persiste, alterna, duplica, exclui e importa fichas", async () => {
  const values = new Map();
  const storageKey = "ordo.character-sheet";
  const legacySheet = {
    agentName: "Ada",
    classId: "combatente",
    nex: 5,
    skills: { fortitude: { training: "trained", otherBonus: 2 } },
    extraField: { preserved: true },
  };
  values.set(storageKey, JSON.stringify(legacySheet));

  globalThis.localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  };
  const state = await import("../js/state.js");

  const legacyId = state.getActiveSheetId();
  assert.equal(typeof legacyId, "string");
  assert.deepEqual(state.getState(), legacySheet);
  assert.deepEqual(JSON.parse(values.get(storageKey)), {
    activeId: legacyId,
    sheets: { [legacyId]: legacySheet },
  });
  assert.deepEqual(state.listSheets(), [
    { id: legacyId, name: "Ada", classId: "combatente", nex: 5 },
  ]);

  state.setState({ nex: 15 });
  assert.equal(state.getState().nex, 15);
  assert.equal(state.getState().extraField.preserved, true);

  const secondId = state.createSheet({
    agentName: "Lia",
    classId: "ocultista",
    nex: 25,
  });
  assert.notEqual(secondId, legacyId);
  assert.equal(state.getActiveSheetId(), secondId);
  assert.deepEqual(state.listSheets(), [
    { id: legacyId, name: "Ada", classId: "combatente", nex: 15 },
    { id: secondId, name: "Lia", classId: "ocultista", nex: 25 },
  ]);

  state.switchSheet(legacyId);
  assert.equal(state.getState().agentName, "Ada");
  const duplicateId = state.duplicateSheet();
  assert.notEqual(duplicateId, legacyId);
  assert.deepEqual(state.getState(), { ...legacySheet, nex: 15 });
  state.setState({ agentName: "Cópia" });
  state.switchSheet(legacyId);
  assert.equal(state.getState().agentName, "Ada");

  state.deleteSheet(duplicateId);
  assert.equal(state.getActiveSheetId(), legacyId);
  state.deleteSheet(secondId);
  assert.equal(state.listSheets().length, 1);
  assert.throws(() => state.deleteSheet(legacyId), RangeError);
  assert.equal(state.listSheets().length, 1);

  state.importState(JSON.stringify({ agentName: "Mara", nex: 5 }));
  const importedId = state.getActiveSheetId();
  assert.notEqual(importedId, legacyId);
  assert.equal(state.getState().agentName, "Mara");
  assert.equal(state.listSheets().length, 2);
  state.switchSheet(legacyId);
  assert.equal(state.getState().agentName, "Ada");
  state.switchSheet(importedId);

  const loadedState = state.loadState();
  assert.deepEqual(loadedState, state.getState());
  assert.equal(state.getActiveSheetId(), importedId);

  const previousState = state.getState();
  const previousStorage = values.get(storageKey);
  assert.throws(() => state.importState("{json inválido"), SyntaxError);
  assert.deepEqual(state.getState(), previousState);
  assert.equal(values.get(storageKey), previousStorage);
});
