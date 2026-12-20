import assert from "node:assert/strict";
import test from "node:test";
import {
  calculatePePerTurnLimit,
  calculateRitualDT,
  calculateSkillBonus,
  calculateStatusMaximos,
} from "../js/rules.js";
import {
  parseDamageFormula,
  rollAttackDamage,
  rollTest,
} from "../js/dice.js";
import {
  sendRollToDiscord,
  sendRitualRollToDiscord,
} from "../js/discord.js";
import { connectToGM, generateRoomCode, initGM } from "../js/sync.js";
import {
  clearRollHistory,
  loadRollHistory,
  MAX_ROLL_HISTORY_ENTRIES,
  PLAYER_ROLL_HISTORY_KEY_PREFIX,
  saveRollHistory,
} from "../js/roll-history.js";

const baseSheet = {
  classId: "combatente",
  nex: 5,
  attributes: { VIG: 1, PRE: 1 },
  skills: {},
};

class FakeEmitter {
  listeners = new Map();

  on(eventName, listener) {
    const listeners = this.listeners.get(eventName) ?? [];
    listeners.push(listener);
    this.listeners.set(eventName, listeners);
  }

  emit(eventName, value) {
    for (const listener of this.listeners.get(eventName) ?? []) {
      listener(value);
    }
  }
}

class FakeConnection extends FakeEmitter {
  constructor(peerId) {
    super();
    this.peer = peerId;
    this.open = false;
    this.sent = [];
  }

  send(message) {
    this.sent.push(message);
  }

  close() {
    this.open = false;
    this.emit("close");
  }
}

class FakePeer extends FakeEmitter {
  constructor(id = "") {
    super();
    this.id = id;
    this.destroyed = false;
    this.connection = null;
  }

  connect(roomCode, options) {
    this.roomCode = roomCode;
    this.connectionOptions = options;
    this.connection = new FakeConnection("master");
    return this.connection;
  }

  destroy() {
    this.destroyed = true;
  }
}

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

test("fórmula de dano aceita dados e valores fixos", () => {
  assert.deepEqual(parseDamageFormula(" 2D6 "), {
    formula: "2d6",
    diceCount: 2,
    dieSides: 6,
    flat: 0,
  });
  assert.deepEqual(parseDamageFormula("5"), {
    formula: "5",
    diceCount: 0,
    dieSides: 0,
    flat: 5,
  });
  assert.throws(() => parseDamageFormula("2d7"), /Die sides/i);
});

test("ataque crítico multiplica apenas os dados de dano base", () => {
  const rolls = [0, 0.2, 0.4, 0.6, 0.8, 0.999, 0.5, 0.25];
  const damage = rollAttackDamage({
    baseFormula: "2d6",
    critical: true,
    criticalMultiplier: 3,
    attributeBonus: 2,
    extraDamage: [{ formula: "1d4", damageType: "Fogo" }],
  }, () => rolls.shift());

  assert.deepEqual(damage.base.rolls, [1, 2, 3, 4, 5, 6]);
  assert.equal(damage.base.total, 21);
  assert.equal(damage.attributeBonus, 2);
  assert.deepEqual(damage.extras[0].rolls, [3]);
  assert.equal(damage.total, 26);

  const fixedDamage = rollAttackDamage({
    baseFormula: "5",
    critical: true,
    criticalMultiplier: 4,
    attributeBonus: 2,
    extraDamage: [{ formula: "3" }],
  });
  assert.equal(fixedDamage.total, 10);
});

test("webhook inclui dano e aviso de acerto crítico", async () => {
  let request;
  await sendRollToDiscord({
    webhookUrl: "https://discord.com/api/webhooks/123456/token",
    agentName: "Agente",
    testName: "Golpe",
    result: {
      rolls: [19],
      selectedDie: 19,
      bonus: 5,
      total: 24,
      natural20: false,
    },
    details: {
      critical: true,
      criticalThreshold: 19,
      criticalMultiplier: 3,
      damageTotal: 18,
      damageType: "Corte",
    },
  }, async (url, options) => {
    request = { url, options };
    return { ok: true, status: 204 };
  });

  const payload = JSON.parse(request.options.body);
  assert.equal(payload.embeds[0].title, "ACERTO CRÍTICO");
  assert.equal(payload.embeds[0].fields.find((field) => field.name === "Crítico").value,
    "SIM — margem 19, dano base x3");
  assert.equal(payload.embeds[0].fields.find((field) => field.name === "Dano total").value, "18");
});

test("webhook publica a rolagem da versão de ritual", async () => {
  let payload;
  await sendRitualRollToDiscord({
    webhookUrl: "https://discord.com/api/webhooks/123456/token",
    agentName: "Agente",
    ritualName: "Chamas do Caos",
    variant: "Discente",
    element: "Energia",
    circle: 2,
    formula: "2d6",
    rolls: [3, 5],
    total: 8,
  }, async (_url, options) => {
    payload = JSON.parse(options.body);
    return { ok: true, status: 204 };
  });

  assert.equal(payload.embeds[0].description, "Agente — Chamas do Caos · Discente");
  assert.equal(payload.embeds[0].fields.find((field) => field.name === "Fórmula").value, "2d6");
  assert.equal(payload.embeds[0].fields.find((field) => field.name === "Resultado final").value, "8");
  assert.equal(payload.embeds[0].fields.find((field) => field.name === "Elemento").value, "Energia");
});

test("sync.js gera código de sala e recebe fichas, rolagens e desconexões", () => {
  const peer = new FakePeer("ORDO1234");
  const sheetUpdates = [];
  const receivedRolls = [];
  const statuses = [];
  const session = initGM({
    roomId: "ORDO1234",
    peerFactory: (id) => {
      assert.equal(id, "ORDO1234");
      return peer;
    },
    onSheets: (sheets) => sheetUpdates.push(sheets),
    onRoll: (roll) => receivedRolls.push(roll),
    onStatus: (status) => statuses.push(status),
  });

  assert.match(generateRoomCode(), /^[A-HJ-NP-Z2-9]{8}$/);
  peer.emit("open", "ORDO1234");
  const connection = new FakeConnection("player-1");
  peer.emit("connection", connection);
  connection.open = true;
  connection.emit("open");
  connection.emit("data", {
    type: "sheet:update",
    sheetId: "sheet-1",
    sheet: { agentName: "Ada" },
  });
  connection.emit("data", {
    type: "roll",
    payload: { agentName: "Ada", testName: "Fortitude", total: 18 },
  });

  assert.equal(sheetUpdates.at(-1)[0].sheetId, "sheet-1");
  assert.equal(sheetUpdates.at(-1)[0].sheet.agentName, "Ada");
  assert.deepEqual(receivedRolls[0], {
    agentName: "Ada",
    testName: "Fortitude",
    total: 18,
    peerId: "player-1",
  });
  assert.equal(statuses.at(-1).connectedCount, 1);

  connection.emit("close");
  assert.deepEqual(sheetUpdates.at(-1), []);
  assert.equal(statuses.at(-1).connectedCount, 0);
  session.close();
  assert.equal(peer.destroyed, true);
});

test("sync.js envia ficha ativa e rolagens, com debounce e desconexão", async () => {
  const peer = new FakePeer();
  let sheet = { agentName: "Ada" };
  let changeSubscriber;
  let unsubscribed = false;
  const statuses = [];
  const session = connectToGM("ORDO1234", {
    peerFactory: (id) => {
      assert.equal(id, undefined);
      return peer;
    },
    getSheet: () => sheet,
    getSheetId: () => "sheet-1",
    subscribe: (subscriber) => {
      changeSubscriber = subscriber;
      return () => {
        unsubscribed = true;
      };
    },
    debounceMs: 0,
    onStatus: (status) => statuses.push(status),
  });

  peer.emit("open", "player-peer");
  assert.equal(peer.roomCode, "ORDO1234");
  assert.deepEqual(peer.connectionOptions, { reliable: true });
  peer.connection.open = true;
  peer.connection.emit("open");
  assert.deepEqual(peer.connection.sent[0], {
    type: "sheet:update",
    sheetId: "sheet-1",
    sheet: { agentName: "Ada" },
  });

  sheet = { agentName: "Ada", nex: 15 };
  changeSubscriber();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(peer.connection.sent[1], {
    type: "sheet:update",
    sheetId: "sheet-1",
    sheet: { agentName: "Ada", nex: 15 },
  });
  assert.equal(session.sendRoll({ testName: "Fortitude", total: 18 }), true);
  assert.equal(peer.connection.sent[2].type, "roll");
  assert.equal(peer.connection.sent[2].payload.sheetId, "sheet-1");
  assert.equal(peer.connection.sent[2].payload.agentName, "Ada");
  assert.equal(peer.connection.sent[2].payload.testName, "Fortitude");
  assert.equal(statuses.at(-1).state, "connected");

  session.disconnect();
  assert.equal(peer.destroyed, true);
  assert.equal(unsubscribed, true);
  assert.equal(statuses.at(-1).state, "disconnected");
  assert.equal(session.sendRoll({ testName: "Fortitude" }), false);
});

test("roll-history.js salva e recupera as 30 rolagens mais recentes", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const history = Array.from({ length: MAX_ROLL_HISTORY_ENTRIES + 2 }, (_, index) => ({
    testName: `Rolagem ${index}`,
    timestamp: new Date(2026, 0, index + 1).toISOString(),
  })).reverse();

  saveRollHistory(history, storage);

  const loaded = loadRollHistory(storage);
  assert.equal(loaded.length, MAX_ROLL_HISTORY_ENTRIES);
  assert.equal(loaded[0].testName, "Rolagem 31");
  assert.equal(loaded.at(-1).testName, "Rolagem 2");
});

test("roll-history.js ignora entradas inválidas sem descartar rolagens válidas", () => {
  const storage = {
    getItem: () => JSON.stringify([
      { testName: "Fortitude", timestamp: "2026-01-01T10:00:00.000Z" },
      { testName: "Inválida", timestamp: "data inválida" },
      null,
    ]),
  };

  assert.deepEqual(loadRollHistory(storage), [
    { testName: "Fortitude", timestamp: "2026-01-01T10:00:00.000Z" },
  ]);
});

test("roll-history.js mantém históricos separados por ficha do jogador", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const firstSheetKey = `${PLAYER_ROLL_HISTORY_KEY_PREFIX}sheet-1`;
  const secondSheetKey = `${PLAYER_ROLL_HISTORY_KEY_PREFIX}sheet-2`;
  const firstRoll = {
    testName: "Fortitude",
    summary: "d20 15 = 15",
    timestamp: "2026-01-01T10:00:00.000Z",
  };

  saveRollHistory([firstRoll], storage, firstSheetKey);

  assert.deepEqual(loadRollHistory(storage, firstSheetKey), [firstRoll]);
  assert.deepEqual(loadRollHistory(storage, secondSheetKey), []);
});

test("roll-history.js limpa cada registro sem afetar os outros", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const playerSheetKey = `${PLAYER_ROLL_HISTORY_KEY_PREFIX}sheet-1`;
  const masterRoll = {
    testName: "Fortitude",
    timestamp: "2026-01-01T10:00:00.000Z",
  };
  const playerRoll = {
    testName: "Reflexos",
    summary: "d20 12 = 12",
    timestamp: "2026-01-01T10:05:00.000Z",
  };

  saveRollHistory([masterRoll], storage);
  saveRollHistory([playerRoll], storage, playerSheetKey);

  clearRollHistory(storage);
  assert.deepEqual(loadRollHistory(storage), []);
  assert.deepEqual(loadRollHistory(storage, playerSheetKey), [playerRoll]);

  saveRollHistory([masterRoll], storage);
  clearRollHistory(storage, playerSheetKey);
  assert.deepEqual(loadRollHistory(storage), [masterRoll]);
  assert.deepEqual(loadRollHistory(storage, playerSheetKey), []);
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

  const attack = {
    id: "attack-1",
    name: "Golpe",
    damageFormula: "2d6",
    criticalThreshold: 19,
    criticalMultiplier: 3,
    attackBonus: 2,
    damageType: "Impacto",
    range: "Curto",
    skillId: "luta",
    damageAttribute: "FOR",
    extraDamage: [{ id: "extra-1", formula: "1d4", damageType: "Fogo" }],
  };
  state.setState({ attacks: [attack] });
  assert.deepEqual(state.getState().attacks, [attack]);
  assert.deepEqual(
    JSON.parse(values.get(storageKey)).sheets[importedId].attacks,
    [attack],
  );
  const ritual = {
    id: "ritual-1",
    name: "Chamas do Caos",
    element: "energia",
    circle: 2,
    execution: "Padrão",
    range: "Curto",
    area: "",
    target: "Uma criatura",
    duration: "Instantânea",
    effect: "Causa dano de energia.",
    resistance: "Reflexos reduz à metade",
    rolls: {
      normal: { formula: "2d6", diceCount: 2, dieSides: 6 },
      discente: { formula: "", diceCount: 0, dieSides: 6 },
      verdadeiro: { formula: "", diceCount: 0, dieSides: 6 },
    },
  };
  state.setState({ rituals: [ritual] });
  assert.deepEqual(state.getState().rituals, [ritual]);
  assert.deepEqual(
    JSON.parse(values.get(storageKey)).sheets[importedId].rituals,
    [ritual],
  );

  const previousState = state.getState();
  const previousStorage = values.get(storageKey);
  assert.throws(() => state.importState("{json inválido"), SyntaxError);
  assert.deepEqual(state.getState(), previousState);
  assert.equal(values.get(storageKey), previousStorage);
});
