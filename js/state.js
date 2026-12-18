const STORAGE_KEY = "ordo.character-sheet";
const EMPTY_STATE = Object.freeze({});
const subscribers = new Set();

function validateState(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new TypeError("The character sheet state must be an object.");
  }

  return Object.freeze({ ...value });
}

function readStoredState() {
  const serializedState = localStorage.getItem(STORAGE_KEY);
  return serializedState === null
    ? EMPTY_STATE
    : validateState(JSON.parse(serializedState));
}

function persistState(nextState) {
  const serializedState = JSON.stringify(nextState);
  if (typeof serializedState !== "string") {
    throw new TypeError("The character sheet state could not be serialized.");
  }

  localStorage.setItem(STORAGE_KEY, serializedState);
}

let state = readStoredState();

export function getState() {
  return state;
}

export function setState(partialState) {
  const patch = validateState(partialState);
  const nextState = validateState({ ...state, ...patch });
  persistState(nextState);
  state = nextState;
  for (const subscriber of subscribers) {
    subscriber(state);
  }

  return state;
}

export function replaceState(nextState) {
  const validatedState = validateState(nextState);
  persistState(validatedState);
  state = validatedState;
  for (const subscriber of subscribers) {
    subscriber(state);
  }

  return state;
}

export function loadState() {
  state = readStoredState();
  for (const subscriber of subscribers) {
    subscriber(state);
  }

  return state;
}

export function exportState() {
  return JSON.stringify(state, null, 2);
}

export function importState(serializedState) {
  if (typeof serializedState !== "string") {
    throw new TypeError("Imported state must be a JSON string.");
  }

  return replaceState(JSON.parse(serializedState));
}

export function subscribe(subscriber) {
  if (typeof subscriber !== "function") {
    throw new TypeError("A state subscriber must be a function.");
  }

  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
}
