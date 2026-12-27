import {
  ATTRIBUTES,
  CLASSES,
  RITUAL_DURATIONS,
  RITUAL_ELEMENTS,
  RITUAL_EXECUTIONS,
  RITUAL_RANGES,
  SKILLS,
  TRAINING_BONUS,
} from "./data.js";
import {
  calculateBlockReduction,
  calculateDefense,
  calculateDodgeDefense,
  calculateLoadLimit,
  calculateMovement,
  calculatePePerTurnLimit,
  calculateRitualDT,
  calculateSkillBonus,
  calculateStatusMaximos,
} from "./rules.js";
import {
  DAMAGE_DIE_SIDES,
  parseDamageFormula,
  rollAttackDamage,
  rollDamageFormula,
  rollTest,
  rollSkillTest,
} from "./dice.js";
import {
  sendRollToDiscord,
  sendRitualRollToDiscord,
  validateDiscordWebhookUrl,
} from "./discord.js";
import { connectToGM } from "./sync.js";
import {
  clearRollHistory,
  loadRollHistory,
  MAX_ROLL_HISTORY_ENTRIES,
  PLAYER_ROLL_HISTORY_KEY_PREFIX,
  saveRollHistory,
} from "./roll-history.js";
import {
  createSheet,
  deleteSheet,
  duplicateSheet,
  exportState,
  getActiveSheetId,
  getState,
  importState,
  listSheets,
  replaceState,
  setState,
  switchSheet,
  subscribe,
} from "./state.js";

const DEFAULT_SHEET = {
  agentName: "",
  classId: "combatente",
  path: "",
  playerName: "",
  origin: "",
  campaignName: "",
  photo: "",
  nex: 5,
  attributes: { AGI: 1, FOR: 1, INT: 1, PRE: 1, VIG: 1 },
  skills: {},
  bonuses: {
    defense: 0,
    block: 0,
    dodge: 0,
    movement: 0,
    pvBonus: 0,
    peBonus: 0,
    sanBonus: 0,
  },
  vitals: {
    pv: { current: 21, max: 21 },
    pe: { current: 3, max: 3 },
    san: { current: 12, max: 12 },
  },
  inventory: [],
  rituals: [],
  abilities: [],
  attacks: [],
  carriedLoad: 0,
};

const RITUAL_VARIANTS = [
  { id: "normal", label: "Base" },
  { id: "discente", label: "Discente" },
  { id: "verdadeiro", label: "Verdadeiro" },
];
const MAX_SOURCE_PHOTO_BYTES = 20 * 1024 * 1024;
const MAX_STORED_PHOTO_BYTES = 300 * 1024;
const PHOTO_MAX_DIMENSION = 512;
const MAX_TOASTS = 3;
const TOAST_DURATION_MS = 2200;
const TOAST_FADE_MS = 260;

const VITALS = [
  { id: "pv", name: "PV", label: "Pontos de vida", bonusId: "pvBonus" },
  { id: "pe", name: "PE", label: "Pontos de esforço", bonusId: "peBonus" },
  { id: "san", name: "SAN", label: "Sanidade", bonusId: "sanBonus" },
];

const TRAINING_LABELS = {
  untrained: "Destreinado",
  trained: "Treinado",
  veteran: "Veterano",
  expert: "Expert",
};

const toastRegion = document.querySelector("#toast-region");
const attributesGrid = document.querySelector("#attributes-grid");
const attributesToggle = document.querySelector("#attributes-toggle");
const vitalBonusToggle = document.querySelector("#vital-bonus-toggle");
const vitalBonusFields = document.querySelector("#vital-bonus-fields");
const vitalsList = document.querySelector("#vitals-list");
const skillsList = document.querySelector("#skills-list");
const skillSearch = document.querySelector("#skill-search");
const skillSearchEmpty = document.querySelector("#skill-search-empty");
const derivedStats = document.querySelector("#derived-stats");
const attacksList = document.querySelector("#attacks-list");
const abilitiesList = document.querySelector("#abilities-list");
const inventoryList = document.querySelector("#inventory-list");
const ritualsList = document.querySelector("#rituals-list");
const importFile = document.querySelector("#import-file");
const agentEditDialog = document.querySelector("#agent-edit-dialog");
const agentEditForm = document.querySelector("#agent-edit-form");
const entryEditDialog = document.querySelector("#entry-edit-dialog");
const entryEditForm = document.querySelector("#entry-edit-form");
const entryEditFields = document.querySelector("#entry-edit-fields");
const webhookDialog = document.querySelector("#webhook-dialog");
const webhookForm = document.querySelector("#webhook-form");
const webhookInput = document.querySelector("#webhook-url");
const syncDialog = document.querySelector("#sync-dialog");
const syncForm = document.querySelector("#sync-form");
const syncRoomInput = document.querySelector("#sync-room-code");
const sheetSelect = document.querySelector("#sheet-select");
const sheetDeleteButton = document.querySelector("#sheet-delete");
const rollHistoryList = document.querySelector("#roll-history-list");
const rollHistoryEmpty = document.querySelector("#roll-history-empty");
const rollHistoryClearButton = document.querySelector("#roll-history-clear");

let discordWebhookUrl = "";
let masterSync = null;
let playerRollHistory = [];
let playerRollHistoryKey = "";
let queuedToast = null;
let attributesEditing = false;
let vitalBonusesEditing = false;
let editingEntry = null;
const expandedRituals = new Set();
const collapsedAbilities = new Set();
const collapsedAttacks = new Set();
const toastTimers = new WeakMap();

function assertRecord(value, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
  return value;
}

function readRecord(value, label, defaults = {}) {
  if (value === undefined) {
    return { ...defaults };
  }
  return { ...defaults, ...assertRecord(value, label) };
}

function readFiniteNumber(value, label, fallback = 0) {
  const resolvedValue = value === undefined ? fallback : value;
  if (typeof resolvedValue !== "number" || !Number.isFinite(resolvedValue)) {
    throw new TypeError(`${label} must be a finite number.`);
  }
  return resolvedValue;
}

function readNonNegativeNumber(value, label, fallback = 0) {
  const number = readFiniteNumber(value, label, fallback);
  if (number < 0) {
    throw new RangeError(`${label} cannot be negative.`);
  }
  return number;
}

function createEntryId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function normalizeEntries(value, label, normalizeEntry) {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new TypeError(`${label} must be an array.`);
  }

  const ids = new Set();
  return value.map((entry, index) => {
    const normalized = normalizeEntry(assertRecord(entry, `${label} item`), index);
    if (ids.has(normalized.id)) {
      throw new TypeError(`${label} contains duplicate entry IDs.`);
    }
    ids.add(normalized.id);
    return normalized;
  });
}

function normalizeSheet(value) {
  const sheet = assertRecord(value, "Character sheet");
  const attributes = readRecord(
    sheet.attributes,
    "Attributes",
    DEFAULT_SHEET.attributes,
  );
  const normalizedAttributes = Object.fromEntries(
    ATTRIBUTES.map(({ id }) => {
      const attribute = readNonNegativeNumber(
        attributes[id],
        `Attribute ${id}`,
        DEFAULT_SHEET.attributes[id],
      );
      if (!Number.isSafeInteger(attribute)) {
        throw new TypeError(`Attribute ${id} must be an integer.`);
      }
      return [id, attribute];
    }),
  );

  const skills = readRecord(sheet.skills, "Skills");
  const normalizedSkills = {};
  for (const [skillId, skillValue] of Object.entries(skills)) {
    if (!SKILLS.some((skill) => skill.id === skillId)) {
      throw new RangeError(`Unknown skill: ${skillId}`);
    }
    const skill = readRecord(skillValue, `Skill ${skillId}`);
    const training = skill.training ?? "untrained";
    if (!Object.hasOwn(TRAINING_BONUS, training)) {
      throw new RangeError(`Unknown training level for ${skillId}: ${training}`);
    }
    normalizedSkills[skillId] = {
      ...skill,
      training,
      otherBonus: readFiniteNumber(
        skill.otherBonus,
        `Other bonus for ${skillId}`,
      ),
    };
  }

  const bonuses = readRecord(sheet.bonuses, "Bonuses", DEFAULT_SHEET.bonuses);
  for (const [key, value] of Object.entries(bonuses)) {
    readFiniteNumber(value, `Bonus ${key}`);
  }

  const vitals = readRecord(sheet.vitals, "Vitals");
  const normalizedVitals = Object.fromEntries(
    VITALS.map(({ id }) => {
      const defaults = DEFAULT_SHEET.vitals[id];
      const vital = readRecord(vitals[id], `Vital ${id}`, defaults);
      const current = readNonNegativeNumber(
        vital.current,
        `${id.toUpperCase()} current`,
        defaults.current,
      );
      const max = readNonNegativeNumber(
        vital.max,
        `${id.toUpperCase()} maximum`,
        defaults.max,
      );
      return [id, { ...vital, current, max }];
    }),
  );

  const inventory = normalizeEntries(sheet.inventory, "Inventory", (item) => {
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name) {
      throw new TypeError("Inventory item name cannot be empty.");
    }
    return {
      ...item,
      id: typeof item.id === "string" && item.id ? item.id : createEntryId("item"),
      name,
      load: readNonNegativeNumber(item.load, "Item load"),
    };
  });

  const rituals = normalizeEntries(sheet.rituals, "Rituals", (ritual) => {
    const name = typeof ritual.name === "string" ? ritual.name.trim() : "";
    const circle = readNonNegativeNumber(ritual.circle, "Ritual circle", 1);
    if (!name || name.length > 100) {
      throw new TypeError("Ritual name must contain between 1 and 100 characters.");
    }
    if (!Number.isInteger(circle) || circle < 1 || circle > 4) {
      throw new RangeError("Ritual circle must be between 1 and 4.");
    }
    const element = ritual.element ?? "";
    if (
      typeof element !== "string" ||
      (element !== "" && !RITUAL_ELEMENTS.some((entry) => entry.id === element))
    ) {
      throw new RangeError(`Unknown ritual element: ${element}`);
    }
    const readRitualText = (key, fallback, maximum) => {
      const field = ritual[key] ?? fallback;
      if (typeof field !== "string" || field.length > maximum) {
        throw new TypeError(`Ritual ${key} must be a string of at most ${maximum} characters.`);
      }
      return field.trim();
    };
    const savedRolls = readRecord(ritual.rolls, "Ritual rolls");
    const rolls = Object.fromEntries(
      RITUAL_VARIANTS.map(({ id }) => {
        const roll = readRecord(
          savedRolls[id],
          `Ritual ${id} roll`,
          { diceCount: 0, dieSides: 6 },
        );
        let formula = roll.formula;
        if (formula === undefined) {
          const diceCount = readNonNegativeNumber(
            roll.diceCount,
            `Ritual ${id} dice count`,
            0,
          );
          if (!Number.isInteger(diceCount) || diceCount > 20) {
            throw new RangeError(`Ritual ${id} dice count must be between 0 and 20.`);
          }
          const dieSides = roll.dieSides ?? 6;
          if (!DAMAGE_DIE_SIDES.includes(dieSides)) {
            throw new RangeError(`Ritual ${id} die has an unsupported number of sides.`);
          }
          formula = diceCount > 0 ? `${diceCount}d${dieSides}` : "";
        }
        if (typeof formula !== "string") {
          throw new TypeError(`Ritual ${id} formula must be a string.`);
        }
        const normalizedFormula = formula.trim()
          ? parseDamageFormula(formula).formula
          : "";
        const parsedFormula = normalizedFormula
          ? parseDamageFormula(normalizedFormula)
          : null;
        return [
          id,
          {
            formula: normalizedFormula,
            diceCount: parsedFormula?.diceCount ?? 0,
            dieSides: parsedFormula?.dieSides ?? 6,
          },
        ];
      }),
    );
    return {
      ...ritual,
      id: typeof ritual.id === "string" && ritual.id ? ritual.id : createEntryId("ritual"),
      name,
      circle,
      element,
      execution: readRitualText("execution", "Padrão", 60),
      range: readRitualText("range", "", 60),
      area: readRitualText("area", "", 120),
      target: readRitualText("target", "", 120),
      duration: readRitualText("duration", "", 80),
      effect: readRitualText("effect", "", 2000),
      resistance: readRitualText("resistance", "", 160),
      rolls,
    };
  });

  const abilities = normalizeEntries(sheet.abilities, "Abilities", (ability) => {
    const title = typeof ability.title === "string" ? ability.title.trim() : "";
    const description = typeof ability.description === "string"
      ? ability.description.trim()
      : "";
    if (!title || title.length > 100) {
      throw new TypeError("Ability title must contain between 1 and 100 characters.");
    }
    if (!description || description.length > 2000) {
      throw new TypeError("Ability description must contain between 1 and 2000 characters.");
    }
    return {
      ...ability,
      id: typeof ability.id === "string" && ability.id
        ? ability.id
        : createEntryId("ability"),
      title,
      description,
    };
  });

  const attacks = normalizeEntries(sheet.attacks, "Attacks", (attack) => {
    const name = typeof attack.name === "string" ? attack.name.trim() : "";
    if (!name || name.length > 100) {
      throw new TypeError("Attack name must contain between 1 and 100 characters.");
    }
    const legacyAttribute = attack.attribute ?? "FOR";
    if (!ATTRIBUTES.some(({ id }) => id === legacyAttribute)) {
      throw new RangeError(`Unknown attack attribute: ${legacyAttribute}`);
    }
    const legacySkill = legacyAttribute === "AGI"
      ? "pontaria"
      : legacyAttribute === "FOR"
        ? "luta"
        : SKILLS.find((skill) => skill.atributoBase === legacyAttribute)?.id ?? "luta";
    const skillId = attack.skillId ?? legacySkill;
    if (typeof skillId !== "string" || !SKILLS.some((skill) => skill.id === skillId)) {
      throw new RangeError(`Unknown attack skill: ${skillId}`);
    }
    const skill = SKILLS.find((entry) => entry.id === skillId);
    let damageFormula = attack.damageFormula;
    if (damageFormula === undefined) {
      const legacyDiceCount = readNonNegativeNumber(
        attack.diceCount,
        "Attack damage dice",
        1,
      );
      const legacyDieSides = attack.dieSides ?? 6;
      if (!Number.isInteger(legacyDiceCount) || legacyDiceCount < 1 || legacyDiceCount > 20) {
        throw new RangeError("Attack damage dice must be an integer between 1 and 20.");
      }
      if (!DAMAGE_DIE_SIDES.includes(legacyDieSides)) {
        throw new RangeError("Attack damage die has an unsupported number of sides.");
      }
      damageFormula = `${legacyDiceCount}d${legacyDieSides}`;
    }
    if (typeof damageFormula !== "string" || !damageFormula.trim()) {
      throw new TypeError("Attack damage formula must be a non-empty string.");
    }
    damageFormula = damageFormula.trim();
    const parsedDamageFormula = parseDamageFormula(damageFormula);
    const criticalThreshold = readNonNegativeNumber(
      attack.criticalThreshold,
      "Attack critical threshold",
      20,
    );
    if (!Number.isInteger(criticalThreshold) || criticalThreshold < 1 || criticalThreshold > 20) {
      throw new RangeError("Attack critical threshold must be between 1 and 20.");
    }
    const criticalMultiplier = readNonNegativeNumber(
      attack.criticalMultiplier,
      "Attack critical multiplier",
      2,
    );
    if (!Number.isSafeInteger(criticalMultiplier) || criticalMultiplier < 2) {
      throw new RangeError("Attack critical multiplier must be an integer of 2 or greater.");
    }
    if (parsedDamageFormula.diceCount * criticalMultiplier > 200) {
      throw new RangeError("Critical damage cannot exceed 200 dice.");
    }
    const damageAttribute = attack.damageAttribute ?? "none";
    if (damageAttribute !== "none" && !ATTRIBUTES.some(({ id }) => id === damageAttribute)) {
      throw new RangeError(`Unknown damage attribute: ${damageAttribute}`);
    }
    const damageType = attack.damageType ?? "";
    const range = attack.range ?? "-";
    if (typeof damageType !== "string" || typeof range !== "string") {
      throw new TypeError("Attack damage type and range must be strings.");
    }
    const normalizedDamageType = damageType.trim();
    const normalizedRange = range.trim() || "-";
    if (normalizedDamageType.length > 60 || normalizedRange.length > 60) {
      throw new RangeError("Attack damage type and range cannot exceed 60 characters.");
    }
    const extraDamage = normalizeEntries(
      attack.extraDamage,
      "Attack extra damage",
      (extra) => {
        const formula = typeof extra.formula === "string" ? extra.formula.trim() : "";
        parseDamageFormula(formula);
        const extraType = extra.damageType ?? "";
        if (typeof extraType !== "string") {
          throw new TypeError("Extra damage type must be a string.");
        }
        const normalizedExtraType = extraType.trim();
        if (normalizedExtraType.length > 60) {
          throw new RangeError("Extra damage type cannot exceed 60 characters.");
        }
        return {
          ...extra,
          id: typeof extra.id === "string" && extra.id
            ? extra.id
            : createEntryId("extra-damage"),
          formula,
          damageType: normalizedExtraType,
        };
      },
    );
    if (extraDamage.length > 10) {
      throw new RangeError("An attack can have at most 10 extra damage entries.");
    }
    const attackBonus = readFiniteNumber(
      attack.attackBonus ?? attack.bonus,
      "Attack bonus",
    );
    return {
      ...attack,
      id: typeof attack.id === "string" && attack.id ? attack.id : createEntryId("attack"),
      name,
      damageFormula: parsedDamageFormula.formula,
      criticalThreshold,
      criticalMultiplier,
      attackBonus,
      bonus: attackBonus,
      damageType: normalizedDamageType,
      range: normalizedRange,
      skillId,
      attribute: skill.atributoBase,
      damageAttribute,
      extraDamage,
    };
  });

  const classId = sheet.classId ?? DEFAULT_SHEET.classId;
  if (!CLASSES.some((agentClass) => agentClass.id === classId)) {
    throw new RangeError(`Unknown class: ${classId}`);
  }

  const agentName = sheet.agentName ?? DEFAULT_SHEET.agentName;
  const path = sheet.path ?? DEFAULT_SHEET.path;
  const playerName = sheet.playerName ?? DEFAULT_SHEET.playerName;
  const origin = sheet.origin ?? DEFAULT_SHEET.origin;
  const campaignName = sheet.campaignName ?? DEFAULT_SHEET.campaignName;
  const photo = sheet.photo ?? DEFAULT_SHEET.photo;
  if (
    typeof agentName !== "string" ||
    typeof path !== "string" ||
    typeof playerName !== "string" ||
    typeof origin !== "string" ||
    typeof campaignName !== "string" ||
    typeof photo !== "string"
  ) {
    throw new TypeError("Character and campaign details must be strings.");
  }
  if (
    agentName.length > 80 ||
    path.length > 80 ||
    playerName.length > 80 ||
    origin.length > 80 ||
    campaignName.length > 100
  ) {
    throw new RangeError("Character and campaign details exceed their length limits.");
  }
  if (photo) {
    const dataUrlMatch = photo.match(/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!dataUrlMatch) {
      throw new TypeError("Character photo must be a JPEG, PNG, or WebP data URL.");
    }
    const encoded = dataUrlMatch[1];
    if (encoded.length % 4 !== 0) {
      throw new TypeError("Character photo contains invalid base64 data.");
    }
    const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
    const photoBytes = Math.floor(encoded.length * 3 / 4) - padding;
    if (photoBytes > MAX_STORED_PHOTO_BYTES) {
      throw new RangeError("Character photo exceeds the compressed size limit.");
    }
  }

  const nex = readNonNegativeNumber(sheet.nex, "NEX", DEFAULT_SHEET.nex);
  if (!Number.isInteger(nex) || nex < 5 || nex > 99) {
    throw new RangeError("NEX must be an integer between 5 and 99.");
  }
  const statusMaximos = calculateStatusMaximos({
    classId,
    nex,
    attributes: normalizedAttributes,
    bonuses,
  });
  const calculatedVitals = Object.fromEntries(
    VITALS.map(({ id }) => {
      const max = statusMaximos[`${id}Max`];
      return [
        id,
        {
          ...normalizedVitals[id],
          max,
        },
      ];
    }),
  );

  return {
    ...DEFAULT_SHEET,
    ...sheet,
    agentName,
    classId,
    path,
    playerName,
    origin,
    campaignName,
    photo,
    nex,
    attributes: normalizedAttributes,
    skills: normalizedSkills,
    bonuses,
    vitals: calculatedVitals,
    inventory,
    rituals,
    abilities,
    attacks,
    carriedLoad: inventory.reduce((total, item) => total + item.load, 0),
  };
}

function appendToast({ message, type, persistent = false }) {
  const toast = document.createElement("div");
  toast.className = `toast${type === "error" ? " toast-error" : type === "info" ? " toast-info" : ""}`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  toast.classList.toggle("toast-persistent", persistent);

  const content = document.createElement("span");
  content.className = "toast-content";
  if (persistent) {
    const lines = message.split("\n");
    const isAttackRoll = lines.some((line) => line.startsWith("Resultado do ataque:"));
    const header = createElement("span", "toast-roll-header", "ROLAGEM // RESULTADO");
    content.append(header);

    let titleText = lines[0];
    const inlineResult = titleText.match(/^(.*?)[:：].*=\s*(-?\d+)\b/);
    if (inlineResult) {
      titleText = inlineResult[1].trim();
      const total = inlineResult[2];
      const resultRow = createElement("div", "toast-roll-result");
      const label = createElement("span", "toast-roll-result-label", "Resultado");
      const value = createElement("strong", "toast-roll-result-value", total);
      value.title = lines[0];
      value.setAttribute("aria-label", `${lines[0]}. Resultado final: ${total}`);
      resultRow.append(label, value);
      content.append(createElement("strong", "toast-roll-title", titleText));
      content.append(resultRow);
    } else {
      content.append(createElement("strong", "toast-roll-title", titleText));
    }

    for (let index = 1; index < lines.length; index += 1) {
      const line = lines[index];
      const damageTotalMatch = line.match(/^Dano total:\s*(-?\d+)\s*$/);
      const ritualTotalMatch = line.match(/^Resultado total:\s*(-?\d+)\s*$/);
      if (damageTotalMatch || ritualTotalMatch) {
        const total = damageTotalMatch?.[1] ?? ritualTotalMatch[1];
        const label = damageTotalMatch ? "Dano total" : "Resultado";
        const row = createElement("div", "toast-roll-result");
        row.append(createElement("span", "toast-roll-result-label", label));
        const value = createElement(
          "strong",
          "toast-roll-result-value",
          total,
        );
        const detailsPrefix = damageTotalMatch
          ? "Detalhes do dano: "
          : "Detalhes da rolagem: ";
        const details = lines[index + 1]?.startsWith(detailsPrefix)
          ? lines[index + 1].slice(detailsPrefix.length)
          : "";
        value.title = details || line;
        value.setAttribute(
          "aria-label",
          `${label}: ${total}${details ? `. ${details}` : ""}`,
        );
        row.append(value);
        content.append(row);
        if (details) {
          index += 1;
        }
        continue;
      }

      const genericMatch = line.match(/^(.*?)=\s*(-?\d+)\s*$/);
      if (genericMatch) {
        const total = genericMatch[2];
        let label = genericMatch[1].replace(/:\s*$/, "").trim();
        if (/^Dano/i.test(label)) {
          label = "Dano";
        } else if (/^Resultado/i.test(label)) {
          label = isAttackRoll ? "Ataque" : "Resultado";
        } else if (/^Total/i.test(line)) {
          label = "Total";
        } else {
          label = label || "Resultado";
        }
        const row = createElement("div", "toast-roll-result");
        row.append(createElement("span", "toast-roll-result-label", label));
        const value = createElement("strong", "toast-roll-result-value", total);
        value.title = line;
        value.setAttribute("aria-label", `${line}. Resultado final: ${total}`);
        row.append(value);
        content.append(row);
      } else if (/^Dados:\s*.*?\bTotal:\s*(-?\d+)\b/.test(line)) {
        const total = line.match(/Total:\s*(-?\d+)/)?.[1];
        const row = createElement("div", "toast-roll-result");
        row.append(createElement("span", "toast-roll-result-label", "Total"));
        const value = createElement("strong", "toast-roll-result-value", total);
        value.title = line;
        value.setAttribute("aria-label", `${line}. Resultado final: ${total}`);
        row.append(value);
        content.append(row);
      } else {
        content.append(createElement("span", "toast-roll-detail", line));
      }
    }
  } else {
    content.textContent = message;
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast-close";
  close.textContent = "×";
  close.setAttribute("aria-label", "Fechar notificação");
  close.addEventListener("click", () => dismissToast(toast));
  toast.append(content, close);

  toastRegion.append(toast);
  const dismissTimer = persistent
    ? null
    : window.setTimeout(() => dismissToast(toast), TOAST_DURATION_MS);
  toastTimers.set(toast, { dismissTimer, fadeTimer: null });
}

function showRollToast(message, type = "info") {
  for (const toast of [...toastRegion.querySelectorAll(".toast-persistent")]) {
    const timers = toastTimers.get(toast);
    if (timers?.dismissTimer) {
      window.clearTimeout(timers.dismissTimer);
    }
    if (timers?.fadeTimer) {
      window.clearTimeout(timers.fadeTimer);
    }
    toastTimers.delete(toast);
    toast.remove();
  }
  appendToast({ message, type, persistent: true });
}

function flushQueuedToast() {
  if (!queuedToast || toastRegion.children.length >= MAX_TOASTS) {
    return;
  }
  const nextToast = queuedToast;
  queuedToast = null;
  appendToast(nextToast);
}

function dismissToast(toast) {
  if (toast.classList.contains("toast-exit")) {
    return;
  }

  const timers = toastTimers.get(toast);
  if (timers) {
    window.clearTimeout(timers.dismissTimer);
  }
  toast.classList.add("toast-exit");
  const fadeTimer = window.setTimeout(() => {
    toast.remove();
    toastTimers.delete(toast);
    flushQueuedToast();
  }, TOAST_FADE_MS);
  toastTimers.set(toast, { dismissTimer: null, fadeTimer });
}

function showToast(message, type = "success") {
  const nextToast = { message, type };
  if (toastRegion.children.length < MAX_TOASTS) {
    appendToast(nextToast);
    return;
  }

  const oldestToast = [...toastRegion.children].find(
    (toast) => !toast.classList.contains("toast-persistent"),
  );
  if (!oldestToast) {
    appendToast(nextToast);
    return;
  }
  if (oldestToast.classList.contains("toast-exit")) {
    if (queuedToast) {
      queuedToast = nextToast;
      return;
    }

    const timers = toastTimers.get(oldestToast);
    if (timers) {
      window.clearTimeout(timers.dismissTimer);
      window.clearTimeout(timers.fadeTimer);
      toastTimers.delete(oldestToast);
    }
    oldestToast.remove();
    appendToast(nextToast);
    return;
  }

  queuedToast = nextToast;
  dismissToast(oldestToast);
}

function describeError(error) {
  return error instanceof Error ? error.message : "Ocorreu um erro inesperado.";
}

function commitState(patch, message = "Ficha salva localmente.") {
  try {
    setState(normalizeSheet({ ...getState(), ...patch }));
    showToast(message);
    return true;
  } catch (error) {
    showToast(`Não foi possível salvar: ${describeError(error)}`, "error");
    render();
    return false;
  }
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function buildClassOptions() {
  const select = document.querySelector("#agent-class");
  for (const agentClass of CLASSES) {
    const option = createElement("option", "", agentClass.nome);
    option.value = agentClass.id;
    select.append(option);
  }
}

function buildAttributeControls() {
  for (const attribute of ATTRIBUTES) {
    const card = createElement("div", "attribute-card");
    const label = createElement("label", "", attribute.sigla);
    const input = document.createElement("input");
    input.id = `attribute-${attribute.id}`;
    input.type = "number";
    input.min = "0";
    input.step = "1";
    input.inputMode = "numeric";
    input.readOnly = true;
    input.dataset.attributeId = attribute.id;
    input.setAttribute("aria-label", attribute.nome);
    input.setAttribute("aria-readonly", "true");
    label.htmlFor = input.id;
    card.append(label, input);
    attributesGrid.append(card);
  }
}

function buildVitalControls() {
  for (const vital of VITALS) {
    const row = createElement("div", `vital-row vital-${vital.id}`);
    const label = createElement("div", "vital-label");
    const displayName = {
      pv: "Vida",
      pe: "Esforço",
      san: "Sanidade",
    }[vital.id];
    label.append(
      createElement("span", "", vital.id.toUpperCase()),
      createElement("span", "vital-name", displayName),
    );
    label.title = vital.label;
    const body = createElement("div", "vital-body");
    const numbers = createElement("div", "vital-numbers");
    const current = document.createElement("input");
    current.type = "number";
    current.min = "0";
    current.step = "any";
    current.inputMode = "decimal";
    current.className = "vital-current-input";
    current.dataset.vitalCurrent = vital.id;
    current.title = "Clique para editar o valor atual";
    current.setAttribute("aria-label", `${vital.label}, valor atual`);
    const maximum = createElement("div", "vital-max");
    maximum.append(createElement("span", "", "/"));
    const maxValue = document.createElement("input");
    maxValue.type = "number";
    maxValue.min = "0";
    maxValue.step = "any";
    maxValue.inputMode = "decimal";
    maxValue.className = "vital-max-value";
    maxValue.dataset.vitalMax = vital.id;
    maxValue.title = "Clique para editar o valor máximo";
    maxValue.setAttribute("aria-label", `${vital.label}, valor máximo`);
    const maximize = createElement("button", "vital-maximize", "Máx");
    maximize.type = "button";
    maximize.dataset.vitalMaximize = vital.id;
    maximize.setAttribute("aria-label", `Maximizar ${vital.id.toUpperCase()}`);
    maximum.append(maxValue);
    numbers.append(current, maximum, maximize);

    const controls = createElement("div", "vital-controls");
    const decrement = createElement("button", "step-button", "−");
    decrement.type = "button";
    decrement.dataset.vitalStep = vital.id;
    decrement.dataset.delta = "-1";
    decrement.setAttribute("aria-label", `Reduzir ${vital.id.toUpperCase()}`);
    const increment = createElement("button", "step-button", "+");
    increment.type = "button";
    increment.dataset.vitalStep = vital.id;
    increment.dataset.delta = "1";
    increment.setAttribute("aria-label", `Aumentar ${vital.id.toUpperCase()}`);
    const progress = document.createElement("progress");
    progress.className = "vital-progress";
    progress.dataset.vitalProgress = vital.id;
    progress.setAttribute("aria-label", vital.label);
    controls.append(decrement, increment);
    body.append(numbers, progress, controls);
    row.append(label, body);
    vitalsList.append(row);
  }
}

function normalizeSearchText(value) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function buildSkillRow(skill) {
  const row = document.createElement("tr");
  row.className = "skill-row";
  row.dataset.skillRow = skill.id;

  const nameCell = createElement("th", "skill-name-cell");
  nameCell.scope = "row";
  const name = createElement("button", "skill-name skill-name-roll");
  name.type = "button";
  name.dataset.rollSkill = skill.id;
  name.setAttribute("aria-label", `Rolar ${skill.nome}`);
  name.append(createElement("span", "", skill.nome));
  if (skill.exigeTreino) {
    const marker = createElement("span", "skill-required", "REQ");
    marker.title = "Exige treinamento";
    marker.setAttribute("aria-label", "Exige treinamento");
    name.append(marker);
  }
  nameCell.append(name);

  const attributeName = ATTRIBUTES.find(({ id }) => id === skill.atributoBase)?.nome;
  row.dataset.search = normalizeSearchText(
    `${skill.nome} ${skill.atributoBase} ${attributeName}`,
  );
  const attributeCell = createElement("td", "skill-attribute", skill.atributoBase);
  attributeCell.dataset.label = "Atributo";
  attributeCell.title = attributeName;

  const trainingSelect = document.createElement("select");
  trainingSelect.dataset.skillTraining = skill.id;
  trainingSelect.setAttribute("aria-label", `Grau de treinamento: ${skill.nome}`);
  trainingSelect.title = "Grau de treinamento";
  for (const [training, bonus] of Object.entries(TRAINING_BONUS)) {
    const label = `${bonus >= 0 ? "+" : ""}${bonus}`;
    const option = createElement("option", "", label);
    option.value = training;
    option.title = label;
    trainingSelect.append(option);
  }
  const trainingCell = createElement("td", "skill-training-cell");
  trainingCell.dataset.label = "Treinamento";
  trainingCell.append(trainingSelect);

  const otherBonus = document.createElement("input");
  otherBonus.type = "number";
  otherBonus.step = "1";
  otherBonus.value = "0";
  otherBonus.dataset.skillBonus = skill.id;
  otherBonus.setAttribute("aria-label", `Outros bônus: ${skill.nome}`);
  otherBonus.title = "Outros bônus";
  const otherCell = createElement("td", "skill-other-cell");
  otherCell.dataset.label = "Outros";
  otherCell.append(otherBonus);

  const total = createElement("output", "skill-total", "+0");
  total.dataset.skillTotal = skill.id;
  total.setAttribute("aria-label", `Bônus total: ${skill.nome}`);
  const totalCell = createElement("td", "skill-total-cell");
  totalCell.dataset.label = "Total";
  totalCell.append(total);

  const roll = createElement("button", "roll-button", "d20");
  roll.type = "button";
  roll.dataset.rollSkill = skill.id;
  roll.setAttribute("aria-label", `Rolar ${skill.nome}`);
  const rollCell = createElement("td", "skill-roll-cell");
  rollCell.append(roll);

  row.append(nameCell, attributeCell, trainingCell, otherCell, totalCell, rollCell);
  return row;
}

function buildSkillControls() {
  const columns = [...skillsList.querySelectorAll("[data-skill-column]")];
  const skillsPerColumn = Math.ceil(SKILLS.length / columns.length);
  SKILLS.forEach((skill, index) => {
    columns[Math.floor(index / skillsPerColumn)].append(buildSkillRow(skill));
  });
}

function buildAttackControls() {
  buildAttackFields(document.querySelector("#attack-form-fields"));
}

function createAttackField(labelText, control, className = "") {
  const field = createElement("label", `field ${className}`.trim());
  field.append(createElement("span", "", labelText), control);
  return field;
}

function appendExtraDamageRow(list, extra = {}) {
  const row = createElement("div", "attack-extra-row");
  if (extra.id) {
    row.dataset.extraId = extra.id;
  }
  const formula = document.createElement("input");
  formula.type = "text";
  formula.maxLength = 20;
  formula.required = true;
  formula.placeholder = "1d6";
  formula.value = extra.formula ?? "1d6";
  formula.dataset.extraDamageFormula = "";
  formula.setAttribute("aria-label", "Fórmula de dano extra");
  const damageType = document.createElement("input");
  damageType.type = "text";
  damageType.maxLength = 60;
  damageType.placeholder = "Tipo de dano";
  damageType.value = extra.damageType ?? "";
  damageType.dataset.extraDamageType = "";
  damageType.setAttribute("aria-label", "Tipo do dano extra");
  const remove = createElement("button", "icon-button attack-extra-remove", "×");
  remove.type = "button";
  remove.dataset.removeExtraDamage = "";
  remove.setAttribute("aria-label", "Remover dano extra");
  row.append(formula, damageType, remove);
  list.append(row);
}

function buildAttackFields(container, attack = {}) {
  container.replaceChildren();
  const values = {
    name: attack.name ?? "",
    damageFormula: attack.damageFormula ?? "1d6",
    criticalThreshold: attack.criticalThreshold ?? 20,
    criticalMultiplier: attack.criticalMultiplier ?? 2,
    attackBonus: attack.attackBonus ?? attack.bonus ?? 0,
    damageType: attack.damageType ?? "",
    range: attack.range ?? "-",
    skillId: attack.skillId ?? "luta",
    damageAttribute: attack.damageAttribute ?? "FOR",
  };
  const name = document.createElement("input");
  name.type = "text";
  name.maxLength = 100;
  name.required = true;
  name.placeholder = "Ex.: Novo Ataque";
  name.value = values.name;
  name.dataset.attackField = "name";

  const damageFormula = document.createElement("input");
  damageFormula.type = "text";
  damageFormula.maxLength = 20;
  damageFormula.required = true;
  damageFormula.placeholder = "1d4";
  damageFormula.value = values.damageFormula;
  damageFormula.dataset.attackField = "damageFormula";

  const criticalThreshold = document.createElement("input");
  criticalThreshold.type = "number";
  criticalThreshold.min = "1";
  criticalThreshold.max = "20";
  criticalThreshold.step = "1";
  criticalThreshold.required = true;
  criticalThreshold.value = String(values.criticalThreshold);
  criticalThreshold.dataset.attackField = "criticalThreshold";

  const criticalMultiplier = document.createElement("input");
  criticalMultiplier.type = "number";
  criticalMultiplier.min = "2";
  criticalMultiplier.step = "1";
  criticalMultiplier.required = true;
  criticalMultiplier.value = String(values.criticalMultiplier);
  criticalMultiplier.dataset.attackField = "criticalMultiplier";

  const attackBonus = document.createElement("input");
  attackBonus.type = "number";
  attackBonus.step = "1";
  attackBonus.value = String(values.attackBonus);
  attackBonus.dataset.attackField = "attackBonus";

  const damageType = document.createElement("input");
  damageType.type = "text";
  damageType.maxLength = 60;
  damageType.placeholder = "Ex.: Balístico";
  damageType.value = values.damageType;
  damageType.dataset.attackField = "damageType";

  const range = document.createElement("input");
  range.type = "text";
  range.maxLength = 60;
  range.placeholder = "Curto, Médio, Longo...";
  range.value = values.range;
  range.dataset.attackField = "range";

  const skill = document.createElement("select");
  skill.required = true;
  skill.dataset.attackField = "skillId";
  for (const entry of SKILLS) {
    const option = createElement("option", "", `${entry.nome} (${entry.atributoBase})`);
    option.value = entry.id;
    option.selected = entry.id === values.skillId;
    skill.append(option);
  }

  const damageAttribute = document.createElement("select");
  damageAttribute.dataset.attackField = "damageAttribute";
  damageAttribute.append(createElement("option", "", "Nenhum"));
  damageAttribute.lastElementChild.value = "none";
  for (const attribute of ATTRIBUTES) {
    const option = createElement("option", "", `${attribute.nome} (${attribute.id})`);
    option.value = attribute.id;
    option.selected = attribute.id === values.damageAttribute;
    damageAttribute.append(option);
  }
  damageAttribute.value = values.damageAttribute;

  container.append(
    createAttackField("Nome *", name, "attack-field-name"),
    createAttackField("Dano *", damageFormula, "attack-field-damage"),
    createAttackField("Crítico *", criticalThreshold, "attack-field-critical"),
    createAttackField("Multiplicador *", criticalMultiplier, "attack-field-multiplier"),
    createAttackField("Ataque bônus", attackBonus, "attack-field-bonus"),
    createAttackField("Tipo de dano", damageType, "attack-field-type"),
    createAttackField("Alcance", range, "attack-field-range"),
    createAttackField("Perícia", skill, "attack-field-skill"),
    createAttackField("Atributo dano", damageAttribute, "attack-field-attribute"),
  );

  const extraSection = createElement("section", "attack-extra-section");
  const extraHeading = createElement("div", "attack-extra-heading");
  extraHeading.append(createElement("span", "", "Dano extra"));
  const addExtra = createElement("button", "button button-subtle attack-extra-add", "Adicionar +");
  addExtra.type = "button";
  addExtra.dataset.addExtraDamage = "";
  extraHeading.append(addExtra);
  const extraList = createElement("div", "attack-extra-list");
  extraList.dataset.extraDamageList = "";
  extraSection.append(extraHeading, extraList);
  container.append(extraSection);
  for (const extra of attack.extraDamage ?? []) {
    appendExtraDamageRow(extraList, extra);
  }
}

function readAttackFields(container) {
  const value = (field) => container.querySelector(`[data-attack-field="${field}"]`).value;
  const name = value("name").trim();
  const damageFormula = value("damageFormula").trim();
  const criticalThreshold = Number(value("criticalThreshold"));
  const criticalMultiplier = Number(value("criticalMultiplier"));
  const attackBonusInput = value("attackBonus");
  const attackBonus = attackBonusInput === "" ? 0 : Number(attackBonusInput);
  const damageType = value("damageType").trim();
  const range = value("range").trim() || "-";
  const skillId = value("skillId");
  const damageAttribute = value("damageAttribute");

  if (!name || name.length > 100) {
    throw new TypeError("Informe um nome de ataque com até 100 caracteres.");
  }
  const parsedDamageFormula = parseDamageFormula(damageFormula);
  if (!Number.isInteger(criticalThreshold) || criticalThreshold < 1 || criticalThreshold > 20) {
    throw new RangeError("A margem crítica deve estar entre 1 e 20.");
  }
  if (!Number.isSafeInteger(criticalMultiplier) || criticalMultiplier < 2) {
    throw new RangeError("O multiplicador crítico deve ser um inteiro igual ou maior que 2.");
  }
  if (parsedDamageFormula.diceCount * criticalMultiplier > 200) {
    throw new RangeError("O dano crítico não pode ultrapassar 200 dados.");
  }
  if (!Number.isFinite(attackBonus)) {
    throw new TypeError("O bônus de ataque deve ser um número válido.");
  }
  if (damageType.length > 60 || range.length > 60) {
    throw new RangeError("Tipo de dano e alcance devem ter até 60 caracteres.");
  }
  if (!SKILLS.some((entry) => entry.id === skillId)) {
    throw new RangeError("Selecione uma perícia válida.");
  }
  if (damageAttribute !== "none" && !ATTRIBUTES.some(({ id }) => id === damageAttribute)) {
    throw new RangeError("Selecione um atributo de dano válido.");
  }

  const extraDamage = [...container.querySelectorAll("[data-extra-damage-list] .attack-extra-row")]
    .map((row) => {
      const formula = row.querySelector("[data-extra-damage-formula]").value.trim();
      const extraType = row.querySelector("[data-extra-damage-type]").value.trim();
      parseDamageFormula(formula);
      if (extraType.length > 60) {
        throw new RangeError("Tipo de dano extra deve ter até 60 caracteres.");
      }
      return {
        id: row.dataset.extraId || createEntryId("extra-damage"),
        formula,
        damageType: extraType,
      };
    });
  if (extraDamage.length > 10) {
    throw new RangeError("Adicione no máximo 10 tipos de dano extra.");
  }

  const skill = SKILLS.find((entry) => entry.id === skillId);
  return {
    name,
    damageFormula: parsedDamageFormula.formula,
    criticalThreshold,
    criticalMultiplier,
    attackBonus,
    bonus: attackBonus,
    damageType,
    range,
    skillId,
    attribute: skill.atributoBase,
    damageAttribute,
    extraDamage,
  };
}

function bindAttackFieldsEvents(container) {
  container.addEventListener("click", (event) => {
    const addButton = event.target.closest("[data-add-extra-damage]");
    if (addButton) {
      const list = container.querySelector("[data-extra-damage-list]");
      if (list.children.length >= 10) {
        showToast("Adicione no máximo 10 tipos de dano extra.", "error");
        return;
      }
      appendExtraDamageRow(list);
      list.lastElementChild.querySelector("input").focus();
      return;
    }

    const removeButton = event.target.closest("[data-remove-extra-damage]");
    if (removeButton) {
      removeButton.closest(".attack-extra-row").remove();
    }
  });
}

function buildRitualControls() {
  buildRitualFields(document.querySelector("#ritual-form-fields"));
}

function createRitualField(labelText, control, className = "") {
  const field = createElement("label", `field ${className}`.trim());
  field.append(createElement("span", "", labelText), control);
  return field;
}

function createRitualTextInput(value, key, placeholder, maxLength) {
  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = maxLength;
  input.value = value;
  input.placeholder = placeholder;
  input.dataset.ritualField = key;
  return input;
}

function buildRitualFields(container, ritual = {}) {
  container.replaceChildren();
  const values = {
    name: ritual.name ?? "",
    element: ritual.element ?? "",
    circle: ritual.circle ?? 1,
    execution: ritual.execution ?? "Padrão",
    range: ritual.range ?? "",
    area: ritual.area ?? "",
    target: ritual.target ?? "",
    duration: ritual.duration ?? "",
    effect: ritual.effect ?? "",
    resistance: ritual.resistance ?? "",
  };
  const fieldGrid = createElement("div", "ritual-form-fields-inner");
  const name = createRitualTextInput(values.name, "name", "Ex.: Novo Ritual", 100);
  name.required = true;
  const element = document.createElement("select");
  element.dataset.ritualField = "element";
  element.append(createElement("option", "", "Não definido"));
  element.lastElementChild.value = "";
  for (const entry of RITUAL_ELEMENTS) {
    const option = createElement("option", "", entry.nome);
    option.value = entry.id;
    element.append(option);
  }
  element.value = values.element;

  const circle = document.createElement("select");
  circle.dataset.ritualField = "circle";
  for (let value = 1; value <= 4; value += 1) {
    const option = createElement("option", "", `${value}º círculo`);
    option.value = String(value);
    circle.append(option);
  }
  circle.value = String(values.circle);

  const createSuggestedSelect = (key, value, suggestions) => {
    const select = document.createElement("select");
    select.dataset.ritualField = key;
    const emptyOption = createElement("option", "", "Não definido");
    emptyOption.value = "";
    select.append(emptyOption);
    for (const suggestion of suggestions) {
      const option = createElement("option", "", suggestion);
      option.value = suggestion;
      select.append(option);
    }
    if (value && !suggestions.includes(value)) {
      const legacyOption = createElement("option", "", value);
      legacyOption.value = value;
      select.append(legacyOption);
    }
    select.value = value;
    return select;
  };
  const execution = createSuggestedSelect(
    "execution",
    values.execution,
    RITUAL_EXECUTIONS,
  );
  const range = createSuggestedSelect("range", values.range, RITUAL_RANGES);
  const area = createRitualTextInput(values.area, "area", "Ex.: esfera de 6 m", 120);
  const target = createRitualTextInput(values.target, "target", "Ex.: uma criatura", 120);
  const duration = createSuggestedSelect(
    "duration",
    values.duration,
    RITUAL_DURATIONS,
  );
  const effect = document.createElement("textarea");
  effect.maxLength = 2000;
  effect.rows = 3;
  effect.value = values.effect;
  effect.placeholder = "Descreva o efeito do ritual";
  effect.dataset.ritualField = "effect";
  const resistance = createRitualTextInput(
    values.resistance,
    "resistance",
    "Ex.: Vontade reduz à metade",
    160,
  );

  fieldGrid.append(
    createRitualField("Nome *", name, "ritual-field-name"),
    createRitualField("Elemento", element, "ritual-field-element"),
    createRitualField("Círculo", circle, "ritual-field-circle"),
    createRitualField("Execução", execution, "ritual-field-execution"),
    createRitualField("Alcance", range, "ritual-field-range"),
    createRitualField("Área", area, "ritual-field-area"),
    createRitualField("Alvo", target, "ritual-field-target"),
    createRitualField("Duração", duration, "ritual-field-duration"),
    createRitualField("Resistência", resistance, "ritual-field-resistance"),
    createRitualField("Efeito", effect, "ritual-field-effect"),
  );

  const formulaFields = createElement("section", "ritual-formulas");
  formulaFields.append(createElement("h3", "", "Dados por versão"));
  for (const variant of RITUAL_VARIANTS) {
    const formula = createRitualTextInput(
      ritual.rolls?.[variant.id]?.formula ?? "",
      `formula-${variant.id}`,
      variant.id === "normal" ? "2d6" : "Opcional (ex.: 3d8)",
      20,
    );
    formula.setAttribute("aria-label", `Dados ${variant.label}`);
    formulaFields.append(
      createRitualField(
        `Dados ${variant.label}`,
        formula,
        `ritual-field-formula ritual-field-formula-${variant.id}`,
      ),
    );
  }
  fieldGrid.append(formulaFields);
  container.append(fieldGrid);
}

function readRitualFields(container) {
  const value = (key) => container.querySelector(`[data-ritual-field="${key}"]`).value.trim();
  const name = value("name");
  const element = value("element");
  const circle = Number(value("circle"));
  if (!name || name.length > 100) {
    throw new TypeError("Informe um nome de ritual com até 100 caracteres.");
  }
  if (!Number.isInteger(circle) || circle < 1 || circle > 4) {
    throw new RangeError("O círculo do ritual deve estar entre 1 e 4.");
  }
  if (element && !RITUAL_ELEMENTS.some((entry) => entry.id === element)) {
    throw new RangeError("Selecione um elemento válido.");
  }

  const rolls = Object.fromEntries(RITUAL_VARIANTS.map((variant) => {
    const formula = value(`formula-${variant.id}`);
    const parsedFormula = formula ? parseDamageFormula(formula) : null;
    return [
      variant.id,
      {
        formula: parsedFormula?.formula ?? "",
        diceCount: parsedFormula?.diceCount ?? 0,
        dieSides: parsedFormula?.dieSides ?? 6,
      },
    ];
  }));
  const ritual = {
    name,
    element,
    circle,
    execution: value("execution"),
    range: value("range"),
    area: value("area"),
    target: value("target"),
    duration: value("duration"),
    effect: value("effect"),
    resistance: value("resistance"),
    rolls,
  };
  const limits = {
    execution: 60,
    range: 60,
    area: 120,
    target: 120,
    duration: 80,
    effect: 2000,
    resistance: 160,
  };
  for (const [key, maximum] of Object.entries(limits)) {
    if (ritual[key].length > maximum) {
      throw new RangeError(`O campo ${key} excede ${maximum} caracteres.`);
    }
  }
  return ritual;
}

function buildStaticControls() {
  buildClassOptions();
  buildAttributeControls();
  buildVitalControls();
  buildSkillControls();
  buildAttackControls();
  buildRitualControls();
}

function createStatCard(label, value, unit = "") {
  const card = createElement("div", "derived-stat");
  card.append(
    createElement("span", "stat-label", label),
    createElement("strong", "stat-value", String(value)),
  );
  if (unit) {
    card.lastElementChild.append(createElement("span", "stat-unit", unit));
  }
  return card;
}

function renderVitals(sheet) {
  for (const vital of VITALS) {
    const values = sheet.vitals[vital.id];
    vitalsList.querySelector(`[data-vital-current="${vital.id}"]`).value =
      String(values.current);
    vitalsList.querySelector(`[data-vital-max="${vital.id}"]`).value =
      String(values.max);
    const progress = vitalsList.querySelector(`[data-vital-progress="${vital.id}"]`);
    progress.max = Math.max(1, values.max);
    progress.value = Math.min(values.current, progress.max);
  }
}

function renderVitalBonuses(sheet) {
  for (const vital of VITALS) {
    vitalBonusFields.querySelector(`[data-vital-bonus="${vital.bonusId}"]`).value =
      String(sheet.bonuses[vital.bonusId]);
  }
  vitalBonusFields.hidden = !vitalBonusesEditing;
  vitalBonusToggle.textContent = vitalBonusesEditing ? "Fechar" : "Bônus +";
  vitalBonusToggle.setAttribute("aria-expanded", String(vitalBonusesEditing));
}

function getDerivedValues(sheet) {
  return [
    { label: "Defesa", value: calculateDefense(sheet) },
    { label: "Bloqueio", value: calculateBlockReduction(sheet) },
    { label: "Esquiva", value: calculateDodgeDefense(sheet) },
    { label: "PE / Turno", value: calculatePePerTurnLimit(sheet) },
    { label: "Deslocamento", value: calculateMovement(sheet), unit: "m" },
    { label: "Limite de carga", value: calculateLoadLimit(sheet), unit: "esp." },
  ];
}

function renderDerivedValues(sheet) {
  const stats = getDerivedValues(sheet);
  derivedStats.replaceChildren(
    ...stats.map(({ label, value, unit }) =>
      createStatCard(label, value, unit),
    ),
  );
}

function renderSkills(sheet) {
  for (const skill of SKILLS) {
    const skillState = sheet.skills[skill.id] ?? {
      training: "untrained",
      otherBonus: 0,
    };
    const row = skillsList.querySelector(`[data-skill-row="${skill.id}"]`);
    const select = row.querySelector(`[data-skill-training="${skill.id}"]`);
    const otherBonus = row.querySelector(`[data-skill-bonus="${skill.id}"]`);
    const total = row.querySelector(`[data-skill-total="${skill.id}"]`);
    const roll = row.querySelector(".roll-button");
    const skillName = row.querySelector(".skill-name-roll");
    const bonus = calculateSkillBonus(sheet, skill.id);
    const requiredWithoutTraining =
      skill.exigeTreino && skillState.training === "untrained";

    select.value = skillState.training;
    row.classList.toggle("is-trained", skillState.training !== "untrained");
    select.title =
      `${TRAINING_LABELS[skillState.training]} · ${TRAINING_BONUS[skillState.training] >= 0 ? "+" : ""}${TRAINING_BONUS[skillState.training]}`;
    otherBonus.value = String(skillState.otherBonus);
    total.textContent = `${bonus >= 0 ? "+" : ""}${bonus}`;
    roll.disabled = requiredWithoutTraining;
    skillName.disabled = requiredWithoutTraining;
    roll.title = requiredWithoutTraining
      ? "Esta perícia exige treinamento."
      : `Rolar ${skill.nome}`;
  }
}

function renderInventory(entries) {
  inventoryList.replaceChildren();
  if (entries.length === 0) {
    inventoryList.append(createElement("div", "empty-state", "Nenhum equipamento registrado."));
    return;
  }

  for (const item of entries) {
    const row = createElement("div", "entry-item");
    const copy = createElement("div", "entry-item-copy");
    copy.append(createElement("strong", "", item.name));
    copy.append(
      createElement("span", "", `${item.load} espaço${item.load === 1 ? "" : "s"}`),
    );

    const actions = createElement("div", "entry-item-actions");
    const edit = createElement("button", "button button-subtle entry-edit-button", "Editar");
    edit.type = "button";
    edit.dataset.editItem = item.id;
    edit.setAttribute("aria-label", `Editar item ${item.name}`);
    actions.append(edit);
    const remove = createElement("button", "icon-button", "×");
    remove.type = "button";
    remove.dataset.removeItem = item.id;
    remove.setAttribute("aria-label", `Remover item ${item.name}`);
    actions.append(remove);
    row.append(copy, actions);
    inventoryList.append(row);
  }
}

function configureCollapsibleEntry(
  toggle,
  content,
  id,
  stateOverrides,
  name,
  defaultExpanded = true,
) {
  const isExpanded = stateOverrides.has(id) ? !defaultExpanded : defaultExpanded;
  content.hidden = !isExpanded;
  toggle.setAttribute("aria-expanded", String(isExpanded));
  toggle.setAttribute(
    "aria-label",
    `${isExpanded ? "Recolher" : "Expandir"} ${name}`,
  );
  toggle.addEventListener("click", () => {
    const nextExpanded = content.hidden;
    content.hidden = !nextExpanded;
    toggle.setAttribute("aria-expanded", String(nextExpanded));
    toggle.setAttribute(
      "aria-label",
      `${nextExpanded ? "Recolher" : "Expandir"} ${name}`,
    );
    if (nextExpanded === defaultExpanded) {
      stateOverrides.delete(id);
    } else {
      stateOverrides.add(id);
    }
  });
}

function renderRituals(rituals, sheet) {
  document.querySelector("#ritual-dt").textContent = String(calculateRitualDT(sheet));
  ritualsList.replaceChildren();
  if (rituals.length === 0) {
    ritualsList.append(createElement("div", "empty-state", "Nenhum ritual registrado."));
    return;
  }

  for (const ritual of rituals) {
    const item = document.createElement("article");
    item.className = "ritual-item";
    const heading = createElement("div", "ritual-card-heading");
    const toggle = createElement("button", "entry-collapse-toggle");
    toggle.type = "button";
    toggle.append(createElement("strong", "ritual-card-name", ritual.name));
    const rolls = createElement("div", "ritual-roll-grid");
    for (const variant of RITUAL_VARIANTS) {
      const dice = ritual.rolls[variant.id];
      const label = variant.id === "normal"
        ? "Rolar Base"
        : variant.id === "discente"
          ? "Rolar Discente"
          : "Rolar Verdadeiro";
      const cell = createElement("div", "ritual-roll-cell");
      cell.append(
        createElement("span", "ritual-roll-label", variant.id.toUpperCase()),
      );
      if (dice.formula) {
        const roll = createElement("button", "ritual-roll-compact");
        roll.type = "button";
        roll.dataset.rollRitual = ritual.id;
        roll.dataset.ritualVariant = variant.id;
        roll.setAttribute(
          "aria-label",
          `${label} do ritual ${ritual.name}, ${dice.formula}`,
        );
        roll.append(createElement("span", "", dice.formula));
        const rollIcon = document.createElement("img");
        rollIcon.src = "assets/figma/roll.svg";
        rollIcon.alt = "";
        roll.append(rollIcon);
        cell.append(roll);
      } else {
        cell.append(createElement("span", "ritual-roll-empty", "-"));
      }
      rolls.append(cell);
    }
    heading.append(toggle);

    const content = createElement("div", "ritual-content");
    configureCollapsibleEntry(
      toggle,
      content,
      ritual.id,
      expandedRituals,
      ritual.name,
      false,
    );
    const badges = createElement("span", "ritual-summary-badges");
    const element = RITUAL_ELEMENTS.find((entry) => entry.id === ritual.element);
    const elementBadge = createElement(
      "span",
      "ritual-element-badge",
      element?.nome ?? "Elemento não definido",
    );
    elementBadge.dataset.element = ritual.element || "none";
    badges.append(
      elementBadge,
      createElement("span", "ritual-circle", `${ritual.circle}º círculo`),
    );
    content.append(badges);

    const metadata = createElement("div", "ritual-metadata");
    const ritualMetadata = [
      ["Execução", ritual.execution],
      ["Alcance", ritual.range],
      ["Duração", ritual.duration],
      ["Resistência", ritual.resistance],
      ["Alvo / Área", [ritual.target, ritual.area].filter(Boolean).join(" / ")],
    ];
    for (const [label, value] of ritualMetadata) {
      const field = createElement("div", "ritual-metadata-field");
      field.append(
        createElement("span", "ritual-metadata-label", label),
        createElement("strong", "ritual-metadata-value", value || "—"),
      );
      metadata.append(field);
    }
    content.append(metadata);
    if (ritual.effect) {
      const effect = createElement("div", "ritual-effect");
      effect.append(
        createElement("span", "ritual-metadata-label", "Efeito"),
        createElement("p", "", ritual.effect),
      );
      content.append(effect);
    }

    const actions = createElement("div", "ritual-actions");
    const edit = createElement("button", "button button-subtle entry-edit-button", "Editar");
    edit.type = "button";
    edit.dataset.editRitual = ritual.id;
    edit.setAttribute("aria-label", `Editar ritual ${ritual.name}`);
    const remove = createElement("button", "button button-subtle ritual-remove", "Remover ritual");
    remove.type = "button";
    remove.dataset.removeRitual = ritual.id;
    actions.append(edit, remove);
    content.append(actions);
    item.append(heading, rolls, content);
    ritualsList.append(item);
  }
}

function renderAbilities(abilities) {
  abilitiesList.replaceChildren();
  if (abilities.length === 0) {
    abilitiesList.append(createElement("div", "empty-state", "Nenhuma habilidade registrada."));
    return;
  }

  for (const ability of abilities) {
    const item = createElement("article", "ability-item");
    const heading = createElement("div", "entry-card-heading");
    const toggle = createElement("button", "entry-collapse-toggle");
    toggle.type = "button";
    toggle.append(createElement("span", "entry-collapse-title", ability.title));
    const content = createElement("div", "ability-content");
    configureCollapsibleEntry(
      toggle,
      content,
      ability.id,
      collapsedAbilities,
      ability.title,
      false,
    );
    const actions = createElement("div", "ability-heading-actions");
    const edit = createElement("button", "button button-subtle entry-edit-button", "Editar");
    edit.type = "button";
    edit.dataset.editAbility = ability.id;
    edit.setAttribute("aria-label", `Editar habilidade ${ability.title}`);
    const remove = createElement("button", "icon-button", "×");
    remove.type = "button";
    remove.dataset.removeAbility = ability.id;
    remove.setAttribute("aria-label", `Remover habilidade ${ability.title}`);
    actions.append(edit, remove);
    heading.append(toggle);
    content.append(actions, createElement("p", "ability-description", ability.description));
    item.append(heading, content);
    abilitiesList.append(item);
  }
}

function renderAttacks(attacks) {
  attacksList.replaceChildren();
  document.querySelector("#attack-count").textContent =
    `${String(attacks.length).padStart(2, "0")} ${attacks.length === 1 ? "ATAQUE" : "ATAQUES"}`;
  if (attacks.length === 0) {
    attacksList.append(createElement("div", "empty-state", "Nenhum ataque criado."));
    return;
  }

  for (const [index, attack] of attacks.entries()) {
    const skill = SKILLS.find(({ id }) => id === attack.skillId);
    const row = createElement("article", "attack-item");
    const heading = createElement("div", "entry-card-heading attack-card-heading");
    const toggle = createElement("button", "entry-collapse-toggle attack-toggle-button");
    toggle.type = "button";
    toggle.append(createElement("span", "entry-collapse-title", attack.name));
    const content = createElement("div", "attack-item-content");
    configureCollapsibleEntry(
      toggle,
      content,
      attack.id,
      collapsedAttacks,
      attack.name,
      false,
    );
    const roll = createElement("button", "button attack-roll");
    roll.type = "button";
    roll.dataset.rollAttack = attack.id;
    roll.setAttribute(
      "aria-label",
      `Rolar ataque ${attack.name} usando ${skill?.nome ?? "Luta"}`,
    );
    const rollIcon = document.createElement("img");
    rollIcon.src = "assets/figma/roll.svg";
    rollIcon.alt = "";
    roll.append(rollIcon, document.createTextNode("Rolar"));
    heading.append(toggle, roll);

    const detailsHeading = createElement("div", "attack-item-heading");
    const kind = createElement("div", "attack-kind");
    kind.append(
      createElement("span", "attack-index", String(index + 1).padStart(2, "0")),
      createElement("span", "attack-category", "/ ATAQUE"),
    );
    const actions = createElement("div", "attack-item-actions");
    const edit = createElement("button", "button button-subtle entry-edit-button", "Editar");
    edit.type = "button";
    edit.dataset.editAttack = attack.id;
    edit.setAttribute("aria-label", `Editar ataque ${attack.name}`);
    const remove = createElement("button", "icon-button attack-remove");
    remove.type = "button";
    remove.dataset.removeAttack = attack.id;
    remove.setAttribute("aria-label", `Remover ataque ${attack.name}`);
    const removeIcon = document.createElement("img");
    removeIcon.src = "assets/figma/delete.svg";
    removeIcon.alt = "";
    remove.append(removeIcon);
    actions.append(edit, remove);
    detailsHeading.append(kind, actions);

    const attackBonus = attack.attackBonus ?? attack.bonus ?? 0;
    const stats = createElement("div", "attack-stats");
    for (const [label, value] of [
      ["DANO", attack.damageFormula],
      ["CRÍTICO", `${attack.criticalThreshold}+ / x${attack.criticalMultiplier}`],
      ["TIPO", attack.damageType || "—"],
      ["ALCANCE", attack.range || "—"],
    ]) {
      const stat = createElement("div", "attack-stat");
      stat.append(
        createElement("span", "attack-stat-label", label),
        createElement("span", "attack-stat-value", value),
      );
      stats.append(stat);
    }

    const footer = createElement("div", "attack-footer");
    const bonus = `${attackBonus >= 0 ? "+" : ""}${attackBonus}`;
    footer.append(createElement(
      "span",
      "attack-test-label",
      `${skill?.nome ?? "Luta"} (${skill?.atributoBase ?? "FOR"}) · bônus ${bonus}`,
    ));
    content.append(detailsHeading, stats, footer);
    row.append(heading, content);
    attacksList.append(row);
  }
}

function updateAttributeEditMode() {
  const label = attributesEditing ? "Bloquear atributos" : "Editar atributos";
  attributesToggle.textContent = label;
  attributesToggle.classList.toggle("is-editing", attributesEditing);
  attributesToggle.setAttribute("aria-label", label);
  attributesToggle.setAttribute("aria-pressed", String(attributesEditing));
  attributesToggle.title = attributesEditing
    ? "Bloquear os atributos e usar os valores para rolagens."
    : "Liberar os atributos para edição.";

  for (const input of attributesGrid.querySelectorAll("[data-attribute-id]")) {
    input.readOnly = !attributesEditing;
    input.setAttribute("aria-readonly", String(!attributesEditing));
    input.title = attributesEditing
      ? "Edite o valor do atributo."
      : "Clique para rolar este atributo.";
  }
}

function renderSheetSwitcher() {
  const sheets = listSheets();
  sheetSelect.replaceChildren(
    ...sheets.map((sheet, index) => {
      const option = createElement("option", "");
      const agentName = sheet.name.trim() || `Agente ${index + 1}`;
      const agentClass = CLASSES.find(({ id }) => id === sheet.classId)?.nome ??
        sheet.classId ??
        "Classe não definida";
      const nex = Number.isFinite(sheet.nex) ? ` · NEX ${sheet.nex}%` : "";
      option.value = sheet.id;
      option.textContent = `${agentName} · ${agentClass}${nex}`;
      option.title = `ID ${sheet.id}`;
      return option;
    }),
  );
  sheetSelect.value = getActiveSheetId() ?? "";
  sheetDeleteButton.disabled = sheets.length <= 1;
}

function render(sheet = getState()) {
  renderSheetSwitcher();
  renderPlayerRollHistory();
  const agentClass = CLASSES.find((entry) => entry.id === sheet.classId)?.nome ??
    "Classe desconhecida";
  document.querySelector("#active-sheet-summary").textContent =
    `${sheet.agentName.trim() || "Agente"} • ${agentClass} • NEX ${sheet.nex}%`;
  document.querySelector("#agent-class-summary").textContent = agentClass;
  document.querySelector("#agent-nex-summary").textContent = `NEX ${sheet.nex}%`;
  document.querySelector("#agent-path-summary").textContent = sheet.path.trim() || "—";
  document.querySelector("#agent-origin-summary").textContent = sheet.origin.trim() || "—";
  document.querySelector("#player-name-summary").textContent = sheet.playerName.trim() || "—";
  document.querySelector("#campaign-name-summary").textContent =
    sheet.campaignName.trim() || "—";
  document.querySelector("#agent-name").value = sheet.agentName;
  document.querySelector("#agent-heading").textContent =
    sheet.agentName.trim() || "Agente";
  document.querySelector("#agent-class").value = sheet.classId;
  document.querySelector("#agent-path").value = sheet.path;
  document.querySelector("#player-name").value = sheet.playerName;
  document.querySelector("#agent-origin").value = sheet.origin;
  document.querySelector("#campaign-name").value = sheet.campaignName;
  document.querySelector("#agent-nex").value = String(sheet.nex);
  renderPhoto(sheet.photo);

  for (const attribute of ATTRIBUTES) {
    attributesGrid.querySelector(`[data-attribute-id="${attribute.id}"]`).value =
      String(sheet.attributes[attribute.id]);
  }
  updateAttributeEditMode();

  function renderPhoto(photo) {
    const image = document.querySelector("#agent-photo");
    const placeholder = document.querySelector("#photo-placeholder");
    const removeButton = document.querySelector("#photo-remove");
    const changeButton = document.querySelector("#photo-change");

    image.hidden = !photo;
    placeholder.hidden = Boolean(photo);
    removeButton.hidden = !photo;
    changeButton.textContent = photo ? "Trocar foto" : "Foto +";
    if (photo) {
      image.src = photo;
    } else {
      image.removeAttribute("src");
    }
  }

  renderVitals(sheet);
  renderVitalBonuses(sheet);
  renderSkills(sheet);
  renderDerivedValues(sheet);
  renderInventory(sheet.inventory);
  renderRituals(sheet.rituals, sheet);
  renderAbilities(sheet.abilities);
  renderAttacks(sheet.attacks);

  document.querySelector("#inventory-load").textContent =
    `${sheet.carriedLoad} / ${calculateLoadLimit(sheet)} espaços`;
  updateWebhookStatus();
}

function updateWebhookStatus() {
  const indicator = document.querySelector(".button-indicator");
  const status = document.querySelector("#webhook-status");
  indicator.classList.toggle("is-connected", Boolean(discordWebhookUrl));
  status.textContent = discordWebhookUrl ? "Configurado" : "Não configurado";
}

function updateSkill(skillId, patch) {
  const sheet = getState();
  const skill = sheet.skills[skillId] ?? {
    training: "untrained",
    otherBonus: 0,
  };
  commitState({
    skills: {
      ...sheet.skills,
      [skillId]: { ...skill, ...patch },
    },
  });
}

function updateVital(vitalId, changes) {
  const sheet = getState();
  commitState({
    vitals: {
      ...sheet.vitals,
      [vitalId]: { ...sheet.vitals[vitalId], ...changes },
    },
  });
}

function activateTab(tabId, focus = false) {
  const tabs = [...document.querySelectorAll("[data-tab]")];
  for (const tab of tabs) {
    const active = tab.dataset.tab === tabId;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active && focus) {
      tab.focus();
    }
  }
  for (const panel of document.querySelectorAll("[data-panel]")) {
    panel.hidden = panel.dataset.panel !== tabId;
  }
}

function formatRoll(skill, result) {
  const dice = result.rolls.map((roll) => `d20 ${roll}`).join(" · ");
  const natural = result.natural20 ? " · 20 natural" : "";
  return `${skill.nome}: [${dice}] → ${result.selectedDie} ${result.bonus >= 0 ? "+" : ""}${result.bonus} = ${result.total}${natural}`;
}

function getPlayerRollHistoryKey() {
  const sheetId = getActiveSheetId();
  if (typeof sheetId !== "string" || !sheetId) {
    throw new TypeError("A ficha ativa não possui um identificador válido.");
  }
  return `${PLAYER_ROLL_HISTORY_KEY_PREFIX}${encodeURIComponent(sheetId)}`;
}

function renderPlayerRollHistory() {
  const nextKey = getPlayerRollHistoryKey();
  if (nextKey !== playerRollHistoryKey) {
    playerRollHistoryKey = nextKey;
    try {
      playerRollHistory = loadRollHistory(localStorage, playerRollHistoryKey);
    } catch (error) {
      playerRollHistory = [];
      showToast(
        `Não foi possível carregar o histórico de rolagens: ${describeError(error)}`,
        "error",
      );
    }
  }

  rollHistoryEmpty.hidden = playerRollHistory.length > 0;
  rollHistoryClearButton.disabled = playerRollHistory.length === 0;
  rollHistoryList.replaceChildren(...playerRollHistory.map((entry) => {
    const item = createElement("li", "roll-history-entry");
    const time = new Date(entry.timestamp);
    const timeLabel = Number.isNaN(time.getTime())
      ? "--:--"
      : time.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const timeElement = createElement("time", "", timeLabel);
    if (!Number.isNaN(time.getTime())) {
      timeElement.dateTime = time.toISOString();
    }
    item.append(
      timeElement,
      createElement("strong", "", entry.testName),
      createElement("span", "", entry.summary),
    );
    return item;
  }));
}

function recordPlayerRoll(testName, summary) {
  const entry = {
    testName,
    summary,
    timestamp: new Date().toISOString(),
  };
  playerRollHistory.unshift(entry);
  playerRollHistory = playerRollHistory.slice(0, MAX_ROLL_HISTORY_ENTRIES);
  renderPlayerRollHistory();

  try {
    saveRollHistory(playerRollHistory, localStorage, playerRollHistoryKey);
  } catch (error) {
    showToast(
      `Rolagem feita, mas não foi possível salvar o histórico: ${describeError(error)}`,
      "error",
    );
  }
}

function clearPlayerRollHistory() {
  if (playerRollHistory.length === 0) {
    return;
  }
  if (!window.confirm("Limpar o histórico desta ficha? Isso não altera o registro salvo no Painel do Mestre.")) {
    return;
  }

  try {
    clearRollHistory(localStorage, playerRollHistoryKey);
    playerRollHistory = [];
    renderPlayerRollHistory();
    showToast("Histórico desta ficha limpo.");
  } catch (error) {
    showToast(
      `Não foi possível limpar o histórico de rolagens: ${describeError(error)}`,
      "error",
    );
  }
}

function sendRollToMaster(testName, result, additional = {}) {
  if (!masterSync) {
    return;
  }
  masterSync.sendRoll({
    agentName: getState().agentName || "Agente",
    playerName: getState().playerName || "",
    testName,
    rolls: result.rolls,
    selectedDie: result.selectedDie,
    bonus: result.bonus,
    total: result.total,
    natural20: result.natural20,
    ...additional,
  });
}

async function handleRoll(skillId) {
  const skill = SKILLS.find((entry) => entry.id === skillId);
  if (!skill) {
    showToast(`Perícia desconhecida: ${skillId}`, "error");
    return;
  }

  try {
    const result = rollSkillTest(getState(), skillId);
    const summary = formatRoll(skill, result);
    showRollToast(summary, result.natural20 ? "success" : "info");
    recordPlayerRoll(skill.nome, summary);
    sendRollToMaster(skill.nome, result);
    if (discordWebhookUrl) {
      try {
        await sendRollToDiscord({
          webhookUrl: discordWebhookUrl,
          agentName: getState().agentName || "Agente",
          testName: skill.nome,
          result,
        });
        showToast("Rolagem enviada ao Discord.", "success");
      } catch (error) {
        showToast(
          `Rolagem feita, mas o envio ao Discord falhou: ${describeError(error)}`,
          "error",
        );
      }
    }
  } catch (error) {
    showToast(`Não foi possível rolar: ${describeError(error)}`, "error");
  }
}

async function handleAttributeRoll(attributeId) {
  const attribute = ATTRIBUTES.find((entry) => entry.id === attributeId);
  if (!attribute) {
    showToast(`Atributo desconhecido: ${attributeId}`, "error");
    return;
  }

  try {
    const sheet = getState();
    const result = rollTest(sheet.attributes[attributeId]);
    const dice = result.rolls.map((roll) => `d20 ${roll}`).join(" · ");
    const natural = result.natural20 ? " · 20 natural" : "";
    const summary =
      `${attribute.sigla}: [${dice}] → ${result.selectedDie} +0 = ${result.total}${natural}`;
    showRollToast(summary, result.natural20 ? "success" : "info");
    recordPlayerRoll(`Atributo ${attribute.sigla}`, summary);
    sendRollToMaster(`Atributo ${attribute.sigla}`, result);

    if (discordWebhookUrl) {
      try {
        await sendRollToDiscord({
          webhookUrl: discordWebhookUrl,
          agentName: sheet.agentName || "Agente",
          testName: `Atributo ${attribute.sigla}`,
          result,
        });
        showToast("Rolagem do atributo enviada ao Discord.", "success");
      } catch (error) {
        showToast(
          `Atributo rolado, mas o envio ao Discord falhou: ${describeError(error)}`,
          "error",
        );
      }
    }
  } catch (error) {
    showToast(`Não foi possível rolar o atributo: ${describeError(error)}`, "error");
  }
}

async function handleAttackRoll(attackId) {
  const attack = getState().attacks.find((entry) => entry.id === attackId);
  if (!attack) {
    showToast("Ataque não encontrado na ficha.", "error");
    return;
  }

  try {
    const sheet = getState();
    const skill = SKILLS.find((entry) => entry.id === attack.skillId);
    if (!skill) {
      throw new RangeError(`Perícia desconhecida: ${attack.skillId}`);
    }
    const skillState = sheet.skills[skill.id] ?? {
      training: "untrained",
      otherBonus: 0,
    };
    if (skill.exigeTreino && skillState.training === "untrained") {
      showToast(`${skill.nome} exige treinamento para realizar este ataque.`, "error");
      return;
    }
    const attackBonus = attack.attackBonus ?? attack.bonus ?? 0;
    const testBonus = calculateSkillBonus(sheet, skill.id) + attackBonus;
    const result = rollTest(sheet.attributes[skill.atributoBase], testBonus);
    const highestNatural = Math.max(...result.rolls);
    const critical = highestNatural >= attack.criticalThreshold;
    const damageAttributeBonus = attack.damageAttribute === "none"
      ? 0
      : sheet.attributes[attack.damageAttribute];
    const damage = rollAttackDamage({
      baseFormula: attack.damageFormula,
      critical,
      criticalMultiplier: attack.criticalMultiplier,
      attributeBonus: damageAttributeBonus,
      extraDamage: attack.extraDamage,
    });
    const testBreakdown =
      `[${result.rolls.join(", ")}] → ${result.selectedDie} ${testBonus >= 0 ? "+" : ""}${testBonus} = ${result.total}`;
    const baseBreakdown =
      `${damage.base.formula}${damage.base.dieSides ? ` [${damage.base.rolls.join(" + ")}]` : ""}${critical && damage.base.diceCount > 0 ? ` (${attack.criticalMultiplier}x crítico)` : ""} = ${damage.base.total}`;
    const damageDetails = [
      `Base ${baseBreakdown}`,
      ...(attack.damageAttribute !== "none"
        ? [`Atributo ${attack.damageAttribute} +${damageAttributeBonus}`]
        : []),
      ...damage.extras.map((extra) =>
        `Extra ${extra.damageType || "sem tipo"} ${extra.formula}${extra.rolls.length > 0 ? ` [${extra.rolls.join(" + ")}]` : ""} = ${extra.total}`,
      ),
    ].join(" · ");
    const summary =
      `${attack.name}\nResultado do ataque: ${testBreakdown}\n${critical ? `CRÍTICO! d20 natural ${highestNatural} (margem ${attack.criticalThreshold})` : "Sem crítico"}\nDano total: ${damage.total}\nDetalhes do dano: ${damageDetails}`;
    showRollToast(summary, critical ? "success" : "info");
    recordPlayerRoll(attack.name, summary);
    sendRollToMaster(attack.name, result, {
      critical,
      criticalThreshold: attack.criticalThreshold,
      criticalMultiplier: attack.criticalMultiplier,
      damage: {
        base: damage.base,
        attribute: attack.damageAttribute,
        attributeBonus: damage.attributeBonus,
        extras: damage.extras,
        damageType: attack.damageType,
        total: damage.total,
      },
    });

    if (discordWebhookUrl) {
      try {
        await sendRollToDiscord({
          webhookUrl: discordWebhookUrl,
          agentName: sheet.agentName || "Agente",
          testName: attack.name,
          result,
          details: {
            critical,
            criticalThreshold: attack.criticalThreshold,
            criticalMultiplier: attack.criticalMultiplier,
            damageTotal: damage.total,
            damageType: attack.damageType,
          },
        });
        showToast("Rolagem de ataque enviada ao Discord.", "success");
      } catch (error) {
        showToast(
          `Ataque rolado, mas o envio ao Discord falhou: ${describeError(error)}`,
          "error",
        );
      }
    }
  } catch (error) {
    showToast(`Não foi possível rolar o ataque: ${describeError(error)}`, "error");
  }
}

function updateAgentNumber(field, input, minimum, maximum) {
  const value = input.valueAsNumber;
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    showToast(`${field} deve ser um inteiro entre ${minimum} e ${maximum}.`, "error");
    render();
    return;
  }
  commitState({ [field]: value });
}

function stepNex(direction) {
  const input = document.querySelector("#agent-nex");
  const inputValue = input.valueAsNumber;
  const current = Number.isInteger(inputValue) ? inputValue : getState().nex;
  const next = Math.max(5, Math.min(99, current + direction * 5));
  if (next !== current) {
    commitState({ nex: next });
  }
}

function bindAgentControls() {
  document.querySelector("#agent-name").addEventListener("change", (event) => {
    commitState({ agentName: event.currentTarget.value.trim() });
  });
  document.querySelector("#agent-class").addEventListener("change", (event) => {
    commitState({ classId: event.currentTarget.value });
  });
  document.querySelector("#agent-path").addEventListener("change", (event) => {
    commitState({ path: event.currentTarget.value.trim() });
  });
  document.querySelector("#player-name").addEventListener("change", (event) => {
    commitState({ playerName: event.currentTarget.value.trim() });
  });
  document.querySelector("#agent-origin").addEventListener("change", (event) => {
    commitState({ origin: event.currentTarget.value.trim() });
  });
  document.querySelector("#campaign-name").addEventListener("change", (event) => {
    commitState({ campaignName: event.currentTarget.value.trim() });
  });
  document.querySelector("#agent-nex").addEventListener("change", (event) => {
    updateAgentNumber("nex", event.currentTarget, 5, 99);
  });
  document.querySelector("#agent-nex").addEventListener("keydown", (event) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      stepNex(event.key === "ArrowUp" ? 1 : -1);
    }
  });
  document.querySelector("#nex-increment").addEventListener("click", () => stepNex(1));
  document.querySelector("#nex-decrement").addEventListener("click", () => stepNex(-1));

  attributesToggle.addEventListener("click", () => {
    attributesEditing = !attributesEditing;
    updateAttributeEditMode();
    if (attributesEditing) {
      attributesGrid.querySelector("[data-attribute-id]")?.focus();
      showToast("Atributos liberados para edição.", "info");
    } else {
      showToast("Atributos bloqueados.", "info");
    }
  });

  attributesGrid.addEventListener("click", (event) => {
    const input = event.target.closest("[data-attribute-id]");
    if (input && !attributesEditing) {
      input.blur();
      void handleAttributeRoll(input.dataset.attributeId);
    }
  });

  attributesGrid.addEventListener("change", (event) => {
    const input = event.target.closest("[data-attribute-id]");
    if (!input) {
      return;
    }
    const value = input.valueAsNumber;
    if (!Number.isSafeInteger(value) || value < 0) {
      showToast("Atributo deve ser um inteiro não negativo.", "error");
      render();
      return;
    }
    const sheet = getState();
    commitState({
      attributes: { ...sheet.attributes, [input.dataset.attributeId]: value },
    });
  });
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.addEventListener("load", () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    }, { once: true });
    image.addEventListener("error", () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("O arquivo selecionado não pôde ser lido como imagem."));
    }, { once: true });
    image.src = objectUrl;
  });
}

function encodeCanvas(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("Não foi possível comprimir a imagem."));
      }
    }, "image/jpeg", quality);
  });
}

async function compressPhoto(file) {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
    throw new TypeError("Selecione uma foto rasterizada (JPEG, PNG, WebP, GIF ou AVIF).");
  }
  if (file.size > MAX_SOURCE_PHOTO_BYTES) {
    throw new RangeError("A foto original não pode ultrapassar 20 MB.");
  }

  const image = await loadImageFile(file);
  const sourceWidth = image.naturalWidth;
  const sourceHeight = image.naturalHeight;
  if (!sourceWidth || !sourceHeight) {
    throw new TypeError("A imagem selecionada não possui dimensões válidas.");
  }

  let bestBlob;
  let maxDimension = PHOTO_MAX_DIMENSION;
  while (maxDimension >= 128) {
    const scale = Math.min(
      1,
      maxDimension / Math.max(sourceWidth, sourceHeight),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) {
      throw new Error("Este navegador não oferece suporte à compressão de imagens.");
    }
    context.fillStyle = "#0b0d12";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    for (const quality of [0.82, 0.68, 0.54, 0.42]) {
      const blob = await encodeCanvas(canvas, quality);
      if (!bestBlob || blob.size < bestBlob.size) {
        bestBlob = blob;
      }
      if (blob.size <= MAX_STORED_PHOTO_BYTES) {
        return blob;
      }
    }
    maxDimension = Math.floor(maxDimension * 0.75);
  }

  if (bestBlob?.size <= MAX_STORED_PHOTO_BYTES) {
    return bestBlob;
  }
  throw new RangeError("A foto não pôde ser comprimida abaixo de 300 KB.");
}

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Não foi possível preparar a foto para salvamento."));
      }
    }, { once: true });
    reader.addEventListener("error", () => {
      reject(reader.error ?? new Error("Não foi possível ler a foto comprimida."));
    }, { once: true });
    reader.readAsDataURL(blob);
  });
}

function bindAgentEditDialog() {
  document.querySelector("#agent-edit-open").addEventListener("click", () => {
    agentEditDialog.showModal();
    document.querySelector("#agent-name").focus();
  });
  document.querySelector("#agent-edit-close").addEventListener("click", () => {
    agentEditDialog.close();
  });
  agentEditForm.addEventListener("submit", (event) => {
    event.preventDefault();
    agentEditDialog.close();
  });
}

function bindPhotoControls() {
  const photoInput = document.querySelector("#photo-file");
  document.querySelector("#photo-change").addEventListener("click", () => {
    photoInput.click();
  });

  document.querySelector("#photo-remove").addEventListener("click", () => {
    commitState({ photo: "" }, "Foto removida e ficha salva.");
  });

  photoInput.addEventListener("change", async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) {
      return;
    }

    showToast("Comprimindo a foto do personagem…", "info");
    try {
      const compressed = await compressPhoto(file);
      const photo = await readBlobAsDataUrl(compressed);
      commitState(
        { photo },
        `Foto comprimida para ${Math.max(1, Math.round(compressed.size / 1024))} KB e salva.`,
      );
    } catch (error) {
      showToast(`Não foi possível salvar a foto: ${describeError(error)}`, "error");
    } finally {
      input.value = "";
    }
  });
}

function bindVitals() {
  vitalBonusToggle.addEventListener("click", () => {
    vitalBonusesEditing = !vitalBonusesEditing;
    renderVitalBonuses(getState());
  });

  vitalBonusFields.addEventListener("change", (event) => {
    const input = event.target.closest("[data-vital-bonus]");
    if (!input) {
      return;
    }
    const bonus = input.value === "" ? 0 : input.valueAsNumber;
    if (!Number.isFinite(bonus)) {
      showToast("O bônus extra deve ser um número válido.", "error");
      render();
      return;
    }
    const sheet = getState();
    commitState({
      bonuses: { ...sheet.bonuses, [input.dataset.vitalBonus]: bonus },
    });
  });

  vitalsList.addEventListener("change", (event) => {
    const maximumInput = event.target.closest("[data-vital-max]");
    if (maximumInput) {
      const maximum = maximumInput.valueAsNumber;
      const vital = VITALS.find(({ id }) => id === maximumInput.dataset.vitalMax);
      if (!vital || !Number.isFinite(maximum) || maximum < 0) {
        showToast("O valor máximo do recurso deve ser um número não negativo.", "error");
        render();
        return;
      }

      const sheet = getState();
      const bonus = sheet.bonuses[vital.bonusId] +
        maximum - sheet.vitals[vital.id].max;
      commitState(
        { bonuses: { ...sheet.bonuses, [vital.bonusId]: bonus } },
        `Máximo de ${vital.name} atualizado.`,
      );
      return;
    }

    const input = event.target.closest("[data-vital-current]");
    if (!input) {
      return;
    }
    const current = input.valueAsNumber;
    if (!Number.isFinite(current) || current < 0) {
      showToast("O valor atual do recurso deve ser um número não negativo.", "error");
      render();
      return;
    }
    updateVital(input.dataset.vitalCurrent, { current });
  });

  vitalsList.addEventListener("click", (event) => {
    const maximizeButton = event.target.closest("[data-vital-maximize]");
    if (maximizeButton) {
      const vital = getState().vitals[maximizeButton.dataset.vitalMaximize];
      updateVital(maximizeButton.dataset.vitalMaximize, { current: vital.max });
      return;
    }

    const button = event.target.closest("[data-vital-step]");
    if (!button) {
      return;
    }
    const vitalId = button.dataset.vitalStep;
    const vital = getState().vitals[vitalId];
    const delta = Number(button.dataset.delta);
    const current = Math.max(0, vital.current + delta);
    updateVital(vitalId, { current });
  });
}

function bindSkills() {
  skillSearch.addEventListener("input", () => {
    const query = normalizeSearchText(skillSearch.value);
    let hasVisibleSkill = false;
    for (const row of skillsList.querySelectorAll("[data-skill-row]")) {
      row.hidden = !row.dataset.search.includes(query);
      hasVisibleSkill ||= !row.hidden;
    }
    skillSearchEmpty.hidden = hasVisibleSkill;
  });

  skillsList.addEventListener("change", (event) => {
    const select = event.target.closest("[data-skill-training]");
    if (select) {
      updateSkill(select.dataset.skillTraining, { training: select.value });
      return;
    }

    const input = event.target.closest("[data-skill-bonus]");
    if (input) {
      const value = input.value === "" ? 0 : input.valueAsNumber;
      if (!Number.isFinite(value)) {
        showToast("Outros bônus deve ser um número válido.", "error");
        render();
        return;
      }
      updateSkill(input.dataset.skillBonus, { otherBonus: value });
    }
  });

  skillsList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-roll-skill]");
    if (button && !button.disabled) {
      void handleRoll(button.dataset.rollSkill);
    }
  });
}

function createEntryEditField(labelText, control) {
  const field = createElement("label", "field");
  field.append(createElement("span", "", labelText), control);
  return field;
}

function setEntryEditControl(control, value) {
  if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
    control.value = String(value ?? "");
  } else if (control instanceof HTMLSelectElement) {
    control.value = String(value ?? "");
  }
  return control;
}

function openEntryEditor(type, id) {
  const sheet = getState();
  const collection = type === "attack"
    ? sheet.attacks
    : type === "ritual"
      ? sheet.rituals
      : type === "ability"
        ? sheet.abilities
        : sheet.inventory;
  const entry = collection.find((item) => item.id === id);
  if (!entry) {
    showToast("Item não encontrado na ficha.", "error");
    return;
  }

  editingEntry = { type, id };
  entryEditFields.replaceChildren();
  const labels = {
    attack: ["ATAQUE // EDITAR", "Editar ataque"],
    ritual: ["RITUAL // EDITAR", "Editar ritual"],
    ability: ["HABILIDADE // EDITAR", "Editar habilidade"],
    item: ["INVENTÁRIO // EDITAR", "Editar equipamento"],
  };
  document.querySelector("#entry-edit-eyebrow").textContent = labels[type][0];
  document.querySelector("#entry-edit-title").textContent = labels[type][1];

  if (type === "attack") {
    buildAttackFields(entryEditFields, entry);
  } else if (type === "ritual") {
    buildRitualFields(entryEditFields, entry);
  } else if (type === "ability") {
    const title = setEntryEditControl(document.createElement("input"), entry.title);
    title.type = "text";
    title.maxLength = 100;
    title.required = true;
    const description = setEntryEditControl(document.createElement("textarea"), entry.description);
    description.rows = 5;
    description.maxLength = 2000;
    description.required = true;
    entryEditFields.append(
      createEntryEditField("Título", title),
      createEntryEditField("Descrição", description),
    );
  } else {
    const name = setEntryEditControl(document.createElement("input"), entry.name);
    name.type = "text";
    name.maxLength = 100;
    name.required = true;
    const load = setEntryEditControl(document.createElement("input"), entry.load);
    load.type = "number";
    load.min = "0";
    load.step = "1";
    load.required = true;
    entryEditFields.append(
      createEntryEditField("Equipamento", name),
      createEntryEditField("Carga", load),
    );
  }

  entryEditDialog.showModal();
  entryEditFields.querySelector("input, textarea, select")?.focus();
}

function bindEntryEditDialog() {
  document.querySelector("#entry-edit-close").addEventListener("click", () => entryEditDialog.close());
  document.querySelector("#entry-edit-cancel").addEventListener("click", () => entryEditDialog.close());

  entryEditForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!editingEntry) {
      return;
    }
    const { type, id } = editingEntry;
    if (type === "attack") {
      let updatedAttack;
      try {
        updatedAttack = readAttackFields(entryEditFields);
      } catch (error) {
        showToast(describeError(error), "error");
        return;
      }
      const attacks = getState().attacks.map((attack) => attack.id === id
        ? { ...attack, ...updatedAttack }
        : attack);
      commitState({ attacks }, "Ataque atualizado e ficha salva.");
    } else if (type === "ritual") {
      let updatedRitual;
      try {
        updatedRitual = readRitualFields(entryEditFields);
      } catch (error) {
        showToast(describeError(error), "error");
        return;
      }
      const rituals = getState().rituals.map((ritual) => ritual.id === id
        ? { ...ritual, ...updatedRitual }
        : ritual);
      commitState({ rituals }, "Ritual atualizado e ficha salva.");
    } else if (type === "ability") {
      const controls = entryEditFields.querySelectorAll("input, select, textarea");
      const [titleControl, descriptionControl] = controls;
      const title = titleControl.value.trim();
      const description = descriptionControl.value.trim();
      if (!title || title.length > 100 || !description || description.length > 2000) {
        showToast("Confira o título e a descrição da habilidade.", "error");
        return;
      }
      const abilities = getState().abilities.map((ability) => ability.id === id
        ? { ...ability, title, description }
        : ability);
      commitState({ abilities }, "Habilidade atualizada e ficha salva.");
    } else {
      const controls = entryEditFields.querySelectorAll("input, select, textarea");
      const [nameControl, loadControl] = controls;
      const name = nameControl.value.trim();
      const load = loadControl.valueAsNumber;
      if (!name || !Number.isFinite(load) || load < 0) {
        showToast("Confira o equipamento e a carga.", "error");
        return;
      }
      const inventory = getState().inventory.map((item) => item.id === id
        ? { ...item, name, load }
        : item);
      const carriedLoad = inventory.reduce((total, item) => total + item.load, 0);
      commitState({ inventory, carriedLoad }, "Equipamento atualizado e ficha salva.");
    }

    entryEditDialog.close();
    editingEntry = null;
  });
}

function bindAttacks() {
  const attackForm = document.querySelector("#attack-form");
  const attackFields = document.querySelector("#attack-form-fields");
  bindAttackFieldsEvents(attackForm);
  bindAttackFieldsEvents(entryEditFields);
  attackForm.addEventListener("submit", (event) => {
    event.preventDefault();
    let attackFieldsValue;
    try {
      attackFieldsValue = readAttackFields(attackFields);
    } catch (error) {
      showToast(describeError(error), "error");
      return;
    }

    const sheet = getState();
    const attack = {
      id: createEntryId("attack"),
      ...attackFieldsValue,
    };
    const saved = commitState(
      { attacks: [...sheet.attacks, attack] },
      "Ataque criado e ficha salva.",
    );
    if (saved) {
      buildAttackFields(attackFields);
    }
  });

  attacksList.addEventListener("click", (event) => {
    const rollButton = event.target.closest("[data-roll-attack]");
    if (rollButton) {
      void handleAttackRoll(rollButton.dataset.rollAttack);
      return;
    }

    const editButton = event.target.closest("[data-edit-attack]");
    if (editButton) {
      openEntryEditor("attack", editButton.dataset.editAttack);
      return;
    }

    const removeButton = event.target.closest("[data-remove-attack]");
    if (removeButton) {
      collapsedAttacks.delete(removeButton.dataset.removeAttack);
      const attacks = getState().attacks.filter(
        (attack) => attack.id !== removeButton.dataset.removeAttack,
      );
      commitState({ attacks }, "Ataque removido e ficha salva.");
    }
  });
}

function bindTabs() {
  const tabs = [...document.querySelectorAll("[data-tab]")];
  for (const tab of tabs) {
    tab.addEventListener("click", () => activateTab(tab.dataset.tab));
    tab.addEventListener("keydown", (event) => {
      const currentIndex = tabs.indexOf(tab);
      let nextIndex = currentIndex;
      if (event.key === "ArrowRight") {
        nextIndex = (currentIndex + 1) % tabs.length;
      } else if (event.key === "ArrowLeft") {
        nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = tabs.length - 1;
      } else {
        return;
      }
      event.preventDefault();
      activateTab(tabs[nextIndex].dataset.tab, true);
    });
  }
  activateTab(tabs[0].dataset.tab);
}

function bindCreateFormToggles() {
  for (const button of document.querySelectorAll("[data-create-toggle]")) {
    const form = document.getElementById(button.getAttribute("aria-controls"));
    if (!form) {
      throw new Error(`Creation form not found for ${button.textContent}.`);
    }

    button.addEventListener("click", () => {
      const isOpen = form.hidden;
      form.hidden = !isOpen;
      button.setAttribute("aria-expanded", String(isOpen));
      button.textContent = isOpen
        ? button.dataset.closeLabel
        : button.dataset.openLabel;
      if (isOpen) {
        form.querySelector("input, select, textarea")?.focus();
      }
    });
  }
}

function bindRituals() {
  const ritualForm = document.querySelector("#ritual-form");
  const ritualFields = document.querySelector("#ritual-form-fields");
  ritualForm.addEventListener("submit", (event) => {
    event.preventDefault();
    let ritualFieldsValue;
    try {
      ritualFieldsValue = readRitualFields(ritualFields);
    } catch (error) {
      showToast(describeError(error), "error");
      return;
    }

    const sheet = getState();
    const saved = commitState({
      rituals: [
        ...sheet.rituals,
        { id: createEntryId("ritual"), ...ritualFieldsValue },
      ],
    }, "Ritual adicionado e ficha salva.");
    if (saved) {
      buildRitualFields(ritualFields);
    }
  });

  ritualsList.addEventListener("click", (event) => {
    const rollButton = event.target.closest("[data-roll-ritual]");
    if (rollButton) {
      void handleRitualRoll(
        rollButton.dataset.rollRitual,
        rollButton.dataset.ritualVariant,
      );
      return;
    }

    const editButton = event.target.closest("[data-edit-ritual]");
    if (editButton) {
      openEntryEditor("ritual", editButton.dataset.editRitual);
      return;
    }

    const removeButton = event.target.closest("[data-remove-ritual]");
    if (removeButton) {
      const ritualId = removeButton.dataset.removeRitual;
      expandedRituals.delete(ritualId);
      const rituals = getState().rituals.filter(
        (ritual) => ritual.id !== ritualId,
      );
      commitState({ rituals }, "Ritual removido e ficha salva.");
    }
  });
}

async function handleRitualRoll(ritualId, variantId) {
  const ritual = getState().rituals.find((entry) => entry.id === ritualId);
  const variant = RITUAL_VARIANTS.find((entry) => entry.id === variantId);
  if (!ritual || !variant) {
    showToast("Ritual ou forma de rolagem não encontrados.", "error");
    return;
  }

  const dice = ritual.rolls[variant.id];
  if (!dice.formula) {
    showToast(`Configure os dados da forma ${variant.label.toLowerCase()}.`, "error");
    return;
  }

  try {
    const result = rollDamageFormula(dice.formula);
    const resultDetails = `${dice.formula}${result.rolls.length > 0 ? ` [${result.rolls.join(" + ")}]` : ""} = ${result.total}`;
    const summary =
      `${ritual.name} — ${variant.label}\n${ritual.element ? `${RITUAL_ELEMENTS.find((entry) => entry.id === ritual.element)?.nome} · ` : ""}${ritual.circle}º círculo\nResultado total: ${result.total}\nDetalhes da rolagem: ${resultDetails}`;
    showRollToast(summary, "info");
    recordPlayerRoll(`${ritual.name} — ${variant.label}`, summary);
    sendRollToMaster(`${ritual.name} — ${variant.label}`, result, {
      formula: dice.formula,
      diceCount: result.diceCount,
      dieSides: result.dieSides,
      ritual: {
        name: ritual.name,
        element: ritual.element,
        circle: ritual.circle,
        variant: variant.label,
        formula: dice.formula,
        rolls: result.rolls,
        total: result.total,
      },
    });
    if (discordWebhookUrl) {
      try {
        await sendRitualRollToDiscord({
          webhookUrl: discordWebhookUrl,
          agentName: getState().agentName || "Agente",
          ritualName: ritual.name,
          variant: variant.label,
          element: RITUAL_ELEMENTS.find((entry) => entry.id === ritual.element)?.nome ?? "",
          circle: ritual.circle,
          formula: dice.formula,
          rolls: result.rolls,
          total: result.total,
        });
        showToast("Rolagem de ritual enviada ao Discord.", "success");
      } catch (error) {
        showToast(
          `Ritual rolado, mas o envio ao Discord falhou: ${describeError(error)}`,
          "error",
        );
      }
    }
  } catch (error) {
    showToast(`Não foi possível rolar o ritual: ${describeError(error)}`, "error");
  }
}

function bindAbilities() {
  document.querySelector("#ability-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const title = document.querySelector("#ability-title").value.trim();
    const description = document.querySelector("#ability-description").value.trim();
    if (
      !title ||
      title.length > 100 ||
      !description ||
      description.length > 2000
    ) {
      showToast(
        "Informe um título (até 100 caracteres) e uma descrição (até 2000 caracteres).",
        "error",
      );
      return;
    }

    const sheet = getState();
    const saved = commitState(
      {
        abilities: [
          ...sheet.abilities,
          { id: createEntryId("ability"), title, description },
        ],
      },
      "Habilidade adicionada e ficha salva.",
    );
    if (saved) {
      event.currentTarget.reset();
    }
  });

  abilitiesList.addEventListener("click", (event) => {
    const editButton = event.target.closest("[data-edit-ability]");
    if (editButton) {
      openEntryEditor("ability", editButton.dataset.editAbility);
      return;
    }

    const removeButton = event.target.closest("[data-remove-ability]");
    if (!removeButton) {
      return;
    }
    collapsedAbilities.delete(removeButton.dataset.removeAbility);
    const abilities = getState().abilities.filter(
      (ability) => ability.id !== removeButton.dataset.removeAbility,
    );
    commitState({ abilities }, "Habilidade removida e ficha salva.");
  });
}

function bindInventory() {
  document.querySelector("#inventory-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const nameInput = document.querySelector("#item-name");
    const loadInput = document.querySelector("#item-load");
    const name = nameInput.value.trim();
    const load = loadInput.valueAsNumber;
    if (!name || !Number.isFinite(load) || load < 0) {
      showToast("Informe um equipamento e uma carga válida.", "error");
      return;
    }

    const sheet = getState();
    const inventory = [
      ...sheet.inventory,
      { id: createEntryId("item"), name, load },
    ];
    const carriedLoad = inventory.reduce((total, item) => total + item.load, 0);
    const saved = commitState(
      { inventory, carriedLoad },
      "Equipamento adicionado e ficha salva.",
    );
    if (saved) {
      event.currentTarget.reset();
      loadInput.value = "1";
    }
  });

  inventoryList.addEventListener("click", (event) => {
    const editButton = event.target.closest("[data-edit-item]");
    if (editButton) {
      openEntryEditor("item", editButton.dataset.editItem);
      return;
    }

    const button = event.target.closest("[data-remove-item]");
    if (!button) {
      return;
    }
    const inventory = getState().inventory.filter(
      (item) => item.id !== button.dataset.removeItem,
    );
    const carriedLoad = inventory.reduce((total, item) => total + item.load, 0);
    commitState({ inventory, carriedLoad }, "Equipamento removido e ficha salva.");
  });
}

function safeFileName(value) {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || "agente";
}

function bindSheetControls() {
  rollHistoryClearButton.addEventListener("click", clearPlayerRollHistory);

  sheetSelect.addEventListener("change", () => {
    try {
      switchSheet(sheetSelect.value);
      showToast("Ficha selecionada.");
    } catch (error) {
      showToast(`Não foi possível trocar de ficha: ${describeError(error)}`, "error");
      render();
    }
  });

  document.querySelector("#sheet-new").addEventListener("click", () => {
    try {
      createSheet(normalizeSheet({}));
      showToast("Nova ficha criada.");
    } catch (error) {
      showToast(`Não foi possível criar a ficha: ${describeError(error)}`, "error");
    }
  });

  document.querySelector("#sheet-duplicate").addEventListener("click", () => {
    try {
      duplicateSheet();
      showToast("Ficha duplicada.");
    } catch (error) {
      showToast(`Não foi possível duplicar a ficha: ${describeError(error)}`, "error");
    }
  });

  sheetDeleteButton.addEventListener("click", () => {
    const activeId = getActiveSheetId();
    const sheets = listSheets();
    const activeSheetSummary = sheets.find(({ id }) => id === activeId);
    if (!activeSheetSummary || sheets.length <= 1) {
      showToast("É necessário manter pelo menos uma ficha.", "error");
      return;
    }
    const name = activeSheetSummary.name.trim() || "Agente sem nome";
    if (!window.confirm(`Excluir a ficha "${name}"? Essa ação não pode ser desfeita.`)) {
      return;
    }

    try {
      deleteSheet(activeId);
      showToast("Ficha excluída.");
    } catch (error) {
      showToast(`Não foi possível excluir a ficha: ${describeError(error)}`, "error");
    }
  });
}

function bindJsonActions() {
  document.querySelector("#export-json").addEventListener("click", () => {
    document.querySelector("#json-menu").open = false;
    try {
      const blob = new Blob([exportState()], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ficha-${safeFileName(getState().agentName)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("Ficha exportada para JSON.");
    } catch (error) {
      showToast(`Não foi possível exportar: ${describeError(error)}`, "error");
    }
  });

  document.querySelector("#import-json").addEventListener("click", () => {
    document.querySelector("#json-menu").open = false;
    importFile.click();
  });

  importFile.addEventListener("change", async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) {
      return;
    }
    try {
      const parsed = JSON.parse(await file.text());
      const normalized = normalizeSheet(parsed);
      if (!window.confirm("Importar este JSON como uma nova ficha? A ficha atual será mantida.")) {
        return;
      }
      importState(JSON.stringify(normalized));
      showToast("Ficha importada como uma nova ficha.");
    } catch (error) {
      showToast(`Não foi possível importar: ${describeError(error)}`, "error");
    } finally {
      input.value = "";
    }
  });
}

function bindWebhook() {
  const dialog = webhookDialog;
  document.querySelector("#webhook-open").addEventListener("click", () => {
    webhookInput.value = discordWebhookUrl;
    dialog.showModal();
    webhookInput.focus();
  });

  const closeDialog = () => dialog.close();
  document.querySelector("#webhook-close").addEventListener("click", closeDialog);
  document.querySelector("#webhook-cancel").addEventListener("click", closeDialog);

  document.querySelector("#webhook-clear").addEventListener("click", () => {
    discordWebhookUrl = "";
    webhookInput.value = "";
    updateWebhookStatus();
    closeDialog();
    showToast("Webhook removido desta sessão.", "info");
  });

  webhookForm.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      discordWebhookUrl = validateDiscordWebhookUrl(webhookInput.value.trim());
      updateWebhookStatus();
      closeDialog();
      showToast("Webhook configurado somente para esta sessão.");
    } catch (error) {
      showToast(`Webhook inválido: ${describeError(error)}`, "error");
    }
  });
}

function updateSyncStatus({ state, message = "" }) {
  const statusLabel = state === "connected"
    ? "Conectado"
    : state === "connecting"
      ? "Conectando…"
      : state === "error"
        ? "Erro"
        : "Desconectado";
  const connected = state === "connected";
  document.querySelector("#sync-status").textContent = statusLabel;
  document.querySelector("#sync-status").classList.toggle("is-connected", connected);
  document.querySelector("#sync-dialog-status").textContent = message
    ? `${statusLabel}: ${message}`
    : statusLabel;
  document.querySelector("#sync-disconnect").disabled = !connected;
  document.querySelector("#sync-connect").disabled =
    connected || state === "connecting";
  if (state === "error") {
    showToast(`Sincronização: ${message}`, "error");
  }
}

function bindMasterSync() {
  const closeDialog = () => syncDialog.close();
  document.querySelector("#sync-open").addEventListener("click", () => {
    syncDialog.showModal();
    syncRoomInput.focus();
  });
  document.querySelector("#sync-close").addEventListener("click", closeDialog);
  document.querySelector("#sync-cancel").addEventListener("click", closeDialog);
  document.querySelector("#sync-disconnect").addEventListener("click", () => {
    masterSync?.disconnect();
    masterSync = null;
    updateSyncStatus({ state: "disconnected" });
  });
  syncForm.addEventListener("submit", (event) => {
    event.preventDefault();
    masterSync?.disconnect();
    masterSync = null;
    try {
      masterSync = connectToGM(syncRoomInput.value.trim(), {
        getSheet: getState,
        getSheetId: getActiveSheetId,
        subscribe,
        onStatus: updateSyncStatus,
      });
    } catch (error) {
      updateSyncStatus({ state: "error", message: describeError(error) });
    }
  });
  window.addEventListener("pagehide", () => masterSync?.disconnect(), { once: true });
}

function initialize() {
  if (listSheets().length === 0) {
    createSheet(normalizeSheet({}));
  } else {
    replaceState(normalizeSheet(getState()));
  }
  const normalized = getState();
  buildStaticControls();
  bindAgentControls();
  bindAgentEditDialog();
  bindEntryEditDialog();
  bindPhotoControls();
  bindVitals();
  bindSkills();
  bindAttacks();
  bindTabs();
  bindCreateFormToggles();
  bindRituals();
  bindAbilities();
  bindInventory();
  bindSheetControls();
  bindJsonActions();
  bindWebhook();
  bindMasterSync();
  subscribe(render);
  render(normalized);
}

initialize();
