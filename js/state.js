const STORAGE_KEY = "ordo.character-sheet";
const EMPTY_STATE = Object.freeze({});
const EMPTY_SHEETS = Object.freeze({});
const EMPTY_STORE = Object.freeze({ activeId: null, sheets: EMPTY_SHEETS });
const subscribers = new Set();

function validateRecord(value, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }

  return Object.freeze({ ...value });
}

function createStore(activeId, sheets) {
  const validatedSheets = Object.fromEntries(
    Object.entries(sheets).map(([id, sheet]) => [
      id,
      validateRecord(sheet, `Sheet ${id}`),
    ]),
  );
  const ids = Object.keys(validatedSheets);

  if (
    (ids.length === 0 && activeId !== null) ||
    (ids.length > 0 &&
      (typeof activeId !== "string" || !Object.hasOwn(validatedSheets, activeId)))
  ) {
    throw new TypeError("The active sheet must exist in the sheet collection.");
  }

  return Object.freeze({
    activeId,
    sheets: Object.freeze(validatedSheets),
  });
}

function validateStore(value) {
  const record = validateRecord(value, "Stored sheet collection");
  if (!Object.hasOwn(record, "sheets") || !Object.hasOwn(record, "activeId")) {
    throw new TypeError("Stored sheet collection must include activeId and sheets.");
  }
  const sheets = validateRecord(record.sheets, "Sheets");
  return createStore(record.activeId, sheets);
}

function generateSheetId(existingSheets = {}) {
  let id;
  do {
    id = typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `sheet-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  } while (Object.hasOwn(existingSheets, id));
  return id;
}

function persistStore(nextStore) {
  const serializedStore = JSON.stringify(nextStore);
  if (typeof serializedStore !== "string") {
    throw new TypeError("The sheet collection could not be serialized.");
  }

  localStorage.setItem(STORAGE_KEY, serializedStore);
}

function readStoredStore() {
  const serializedStore = localStorage.getItem(STORAGE_KEY);
  if (serializedStore === null) {
    return EMPTY_STORE;
  }

  const parsedStore = JSON.parse(serializedStore);
  if (
    parsedStore !== null &&
    typeof parsedStore === "object" &&
    !Array.isArray(parsedStore) &&
    Object.hasOwn(parsedStore, "activeId") &&
    Object.hasOwn(parsedStore, "sheets")
  ) {
    return validateStore(parsedStore);
  }

  const legacySheet = validateRecord(parsedStore, "Legacy character sheet");
  const id = generateSheetId();
  const migratedStore = createStore(id, { [id]: legacySheet });
  persistStore(migratedStore);
  return migratedStore;
}

let store = readStoredStore();

function activeSheet() {
  return store.activeId === null
    ? EMPTY_STATE
    : store.sheets[store.activeId];
}

function notifySubscribers() {
  for (const subscriber of subscribers) {
    subscriber(activeSheet());
  }
}

function commitStore(nextStore) {
  persistStore(nextStore);
  store = nextStore;
  notifySubscribers();
  return activeSheet();
}

export function getState() {
  return activeSheet();
}

export function getActiveSheetId() {
  return store.activeId;
}

export function listSheets() {
  return Object.entries(store.sheets).map(([id, sheet]) => ({
    id,
    name: typeof sheet.agentName === "string" ? sheet.agentName : "",
    classId: typeof sheet.classId === "string" ? sheet.classId : "",
    nex: typeof sheet.nex === "number" ? sheet.nex : null,
  }));
}

export function createSheet(sheet) {
  const validatedSheet = validateRecord(sheet, "New character sheet");
  const id = generateSheetId(store.sheets);
  commitStore(createStore(id, { ...store.sheets, [id]: validatedSheet }));
  return id;
}

export function switchSheet(id) {
  if (typeof id !== "string" || !Object.hasOwn(store.sheets, id)) {
    throw new RangeError(`Unknown sheet: ${id}`);
  }
  if (store.activeId === id) {
    return activeSheet();
  }

  return commitStore(createStore(id, store.sheets));
}

export function duplicateSheet(id = store.activeId) {
  if (typeof id !== "string" || !Object.hasOwn(store.sheets, id)) {
    throw new RangeError(`Unknown sheet: ${id}`);
  }

  const duplicate = JSON.parse(JSON.stringify(store.sheets[id]));
  return createSheet(duplicate);
}

export function deleteSheet(id = store.activeId) {
  if (typeof id !== "string" || !Object.hasOwn(store.sheets, id)) {
    throw new RangeError(`Unknown sheet: ${id}`);
  }
  const ids = Object.keys(store.sheets);
  if (ids.length <= 1) {
    throw new RangeError("At least one character sheet must remain.");
  }

  const sheets = { ...store.sheets };
  delete sheets[id];
  const activeId = store.activeId === id
    ? Object.keys(sheets)[0]
    : store.activeId;
  return commitStore(createStore(activeId, sheets));
}

export function setState(partialState) {
  if (store.activeId === null) {
    throw new Error("Create a character sheet before updating its state.");
  }
  const patch = validateRecord(partialState, "Character sheet update");
  const nextSheet = validateRecord(
    { ...activeSheet(), ...patch },
    "Character sheet",
  );
  const sheets = { ...store.sheets, [store.activeId]: nextSheet };
  return commitStore(createStore(store.activeId, sheets));
}

export function replaceState(nextState) {
  if (store.activeId === null) {
    throw new Error("Create a character sheet before replacing its state.");
  }
  const nextSheet = validateRecord(nextState, "Character sheet");
  const sheets = { ...store.sheets, [store.activeId]: nextSheet };
  return commitStore(createStore(store.activeId, sheets));
}

export function loadState() {
  store = readStoredStore();
  notifySubscribers();
  return activeSheet();
}

export function exportState() {
  return JSON.stringify(activeSheet(), null, 2);
}

export function importState(serializedState) {
  if (typeof serializedState !== "string") {
    throw new TypeError("Imported state must be a JSON string.");
  }

  const importedSheet = validateRecord(
    JSON.parse(serializedState),
    "Imported character sheet",
  );
  createSheet(importedSheet);
  return activeSheet();
}

export function subscribe(subscriber) {
  if (typeof subscriber !== "function") {
    throw new TypeError("A state subscriber must be a function.");
  }

  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
}
