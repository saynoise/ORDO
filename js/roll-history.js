const GM_STORAGE_KEY = "ordo.gm-roll-history.v1";
export const PLAYER_ROLL_HISTORY_KEY_PREFIX = "ordo.player-roll-history.";
export const MAX_ROLL_HISTORY_ENTRIES = 30;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function loadRollHistory(
  storage = globalThis.localStorage,
  storageKey = GM_STORAGE_KEY,
) {
  if (!storage || typeof storage.getItem !== "function") {
    throw new TypeError("Roll history storage is unavailable.");
  }
  if (typeof storageKey !== "string" || !storageKey.trim()) {
    throw new TypeError("Roll history storage key must be a non-empty string.");
  }

  const serializedHistory = storage.getItem(storageKey);
  if (serializedHistory === null) {
    return [];
  }

  const parsedHistory = JSON.parse(serializedHistory);
  if (!Array.isArray(parsedHistory)) {
    throw new TypeError("Stored roll history must be an array.");
  }

  return parsedHistory
    .filter((entry) =>
      isRecord(entry) &&
      typeof entry.timestamp === "string" &&
      Number.isFinite(Date.parse(entry.timestamp)))
    .slice(0, MAX_ROLL_HISTORY_ENTRIES);
}

export function saveRollHistory(
  history,
  storage = globalThis.localStorage,
  storageKey = GM_STORAGE_KEY,
) {
  if (!Array.isArray(history)) {
    throw new TypeError("Roll history must be an array.");
  }
  if (!storage || typeof storage.setItem !== "function") {
    throw new TypeError("Roll history storage is unavailable.");
  }
  if (typeof storageKey !== "string" || !storageKey.trim()) {
    throw new TypeError("Roll history storage key must be a non-empty string.");
  }

  const serializedHistory = JSON.stringify(
    history.slice(0, MAX_ROLL_HISTORY_ENTRIES),
  );
  if (typeof serializedHistory !== "string") {
    throw new TypeError("Roll history could not be serialized.");
  }

  storage.setItem(storageKey, serializedHistory);
}

export function clearRollHistory(
  storage = globalThis.localStorage,
  storageKey = GM_STORAGE_KEY,
) {
  if (!storage || typeof storage.removeItem !== "function") {
    throw new TypeError("Roll history storage is unavailable.");
  }
  if (typeof storageKey !== "string" || !storageKey.trim()) {
    throw new TypeError("Roll history storage key must be a non-empty string.");
  }

  storage.removeItem(storageKey);
}
