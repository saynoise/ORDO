import { ATTRIBUTES, CLASSES, SKILLS, TRAINING_BONUS } from "./data.js";
import {
  calculateBlockReduction,
  calculateDefense,
  calculateDodgeDefense,
  calculateLoadLimit,
  calculateMovement,
  calculatePePerTurnLimit,
  calculateSkillBonus,
  calculateStatusMaximos,
} from "./rules.js";
import {
  DAMAGE_DIE_SIDES,
  rollAttackTest,
  rollDice,
  rollTest,
  rollSkillTest,
} from "./dice.js";
import { sendRollToDiscord, validateDiscordWebhookUrl } from "./discord.js";
import { connectToGM } from "./sync.js";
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
  { id: "normal", label: "Normal" },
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
const webhookDialog = document.querySelector("#webhook-dialog");
const webhookForm = document.querySelector("#webhook-form");
const webhookInput = document.querySelector("#webhook-url");
const syncDialog = document.querySelector("#sync-dialog");
const syncForm = document.querySelector("#sync-form");
const syncRoomInput = document.querySelector("#sync-room-code");
const sheetSelect = document.querySelector("#sheet-select");
const sheetDeleteButton = document.querySelector("#sheet-delete");

let discordWebhookUrl = "";
let masterSync = null;
let queuedToast = null;
let attributesEditing = false;
let vitalBonusesEditing = false;
const collapsedRituals = new Set();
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
    const circle = readNonNegativeNumber(ritual.circle, "Ritual circle");
    if (!name) {
      throw new TypeError("Ritual name cannot be empty.");
    }
    if (!Number.isInteger(circle) || circle < 1 || circle > 4) {
      throw new RangeError("Ritual circle must be between 1 and 4.");
    }
    const savedRolls = readRecord(ritual.rolls, "Ritual rolls");
    const rolls = Object.fromEntries(
      RITUAL_VARIANTS.map(({ id }) => {
        const roll = readRecord(
          savedRolls[id],
          `Ritual ${id} roll`,
          { diceCount: 0, dieSides: 6 },
        );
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
        return [id, { diceCount, dieSides }];
      }),
    );
    return {
      ...ritual,
      id: typeof ritual.id === "string" && ritual.id ? ritual.id : createEntryId("ritual"),
      name,
      circle,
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
    if (!ATTRIBUTES.some(({ id }) => id === attack.attribute)) {
      throw new RangeError(`Unknown attack attribute: ${attack.attribute}`);
    }
    const diceCount = readNonNegativeNumber(attack.diceCount, "Attack damage dice");
    if (!Number.isInteger(diceCount) || diceCount < 1 || diceCount > 20) {
      throw new RangeError("Attack damage dice must be an integer between 1 and 20.");
    }
    if (!DAMAGE_DIE_SIDES.includes(attack.dieSides)) {
      throw new RangeError("Attack damage die has an unsupported number of sides.");
    }
    return {
      ...attack,
      id: typeof attack.id === "string" && attack.id ? attack.id : createEntryId("attack"),
      name,
      attribute: attack.attribute,
      diceCount,
      dieSides: attack.dieSides,
      bonus: readFiniteNumber(attack.bonus, "Attack bonus"),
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

function appendToast({ message, type }) {
  const toast = document.createElement("div");
  toast.className = `toast${type === "error" ? " toast-error" : type === "info" ? " toast-info" : ""}`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  toast.textContent = message;
  toastRegion.append(toast);
  const dismissTimer = window.setTimeout(() => dismissToast(toast), TOAST_DURATION_MS);
  toastTimers.set(toast, { dismissTimer, fadeTimer: null });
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

  const oldestToast = toastRegion.firstElementChild;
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
    const option = createElement(
      "option",
      "",
      `${bonus >= 0 ? "+" : ""}${bonus}`,
    );
    option.value = training;
    option.title = TRAINING_LABELS[training];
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
  const attributeSelect = document.querySelector("#attack-attribute");
  for (const { id, nome } of ATTRIBUTES) {
    const option = createElement("option", "", `${nome} (${id})`);
    option.value = id;
    attributeSelect.append(option);
  }
  attributeSelect.value = "FOR";

  const dieSelect = document.querySelector("#attack-die-sides");
  for (const sides of DAMAGE_DIE_SIDES) {
    const option = createElement("option", "", `d${sides}`);
    option.value = String(sides);
    dieSelect.append(option);
  }
  dieSelect.value = "6";
}

function buildRitualControls() {
  for (const { id } of RITUAL_VARIANTS) {
    const dieSelect = document.querySelector(`#ritual-${id}-sides`);
    for (const sides of DAMAGE_DIE_SIDES) {
      const option = createElement("option", "", `d${sides}`);
      option.value = String(sides);
      option.selected = sides === 6;
      dieSelect.append(option);
    }
  }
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
    const remove = createElement("button", "icon-button", "×");
    remove.type = "button";
    remove.dataset.removeItem = item.id;
    remove.setAttribute("aria-label", `Remover item ${item.name}`);
    actions.append(remove);
    row.append(copy, actions);
    inventoryList.append(row);
  }
}

function renderRituals(rituals) {
  ritualsList.replaceChildren();
  if (rituals.length === 0) {
    ritualsList.append(createElement("div", "empty-state", "Nenhum ritual registrado."));
    return;
  }

  for (const ritual of rituals) {
    const item = document.createElement("details");
    item.className = "ritual-item";
    item.open = !collapsedRituals.has(ritual.id);
    item.addEventListener("toggle", () => {
      if (item.open) {
        collapsedRituals.delete(ritual.id);
      } else {
        collapsedRituals.add(ritual.id);
      }
    });

    const summary = createElement("summary", "ritual-summary", ritual.name);
    const content = createElement("div", "ritual-content");
    content.append(createElement("span", "ritual-circle", `${ritual.circle}º círculo`));

    const rolls = createElement("div", "ritual-roll-list");
    for (const variant of RITUAL_VARIANTS) {
      const dice = ritual.rolls[variant.id];
      const row = createElement("div", "ritual-roll-row");
      row.append(createElement("span", "ritual-roll-label", variant.label));
      row.append(
        createElement(
          "strong",
          "ritual-roll-value",
          dice.diceCount > 0 ? `${dice.diceCount}d${dice.dieSides}` : "Não configurado",
        ),
      );
      const roll = createElement("button", "button button-subtle ritual-roll-button", "Rolar");
      roll.type = "button";
      roll.disabled = dice.diceCount === 0;
      roll.dataset.rollRitual = ritual.id;
      roll.dataset.ritualVariant = variant.id;
      roll.setAttribute(
        "aria-label",
        `Rolar ${ritual.name}, forma ${variant.label.toLowerCase()}`,
      );
      row.append(roll);
      rolls.append(row);
    }
    content.append(rolls);

    const remove = createElement("button", "button button-subtle ritual-remove", "Remover ritual");
    remove.type = "button";
    remove.dataset.removeRitual = ritual.id;
    content.append(remove);
    item.append(summary, content);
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
    const heading = createElement("div", "ability-heading");
    heading.append(createElement("h3", "", ability.title));
    const remove = createElement("button", "icon-button", "×");
    remove.type = "button";
    remove.dataset.removeAbility = ability.id;
    remove.setAttribute("aria-label", `Remover habilidade ${ability.title}`);
    heading.append(remove);
    item.append(heading, createElement("p", "ability-description", ability.description));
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
    const row = createElement("article", "attack-item");
    const heading = createElement("div", "attack-item-heading");
    const kind = createElement("div", "attack-kind");
    kind.append(
      createElement("span", "attack-index", String(index + 1).padStart(2, "0")),
      createElement("span", "attack-category", "/ ATAQUE"),
    );
    const remove = createElement("button", "icon-button attack-remove");
    remove.type = "button";
    remove.dataset.removeAttack = attack.id;
    remove.setAttribute("aria-label", `Remover ataque ${attack.name}`);
    const removeIcon = document.createElement("img");
    removeIcon.src = "assets/figma/delete.svg";
    removeIcon.alt = "";
    remove.append(removeIcon);
    heading.append(kind, remove);

    const title = createElement("h3", "attack-title", attack.name);
    const attributeName = ATTRIBUTES.find(({ id }) => id === attack.attribute)?.nome;
    const bonus = `${attack.bonus >= 0 ? "+" : ""}${attack.bonus}`;
    const stats = createElement("div", "attack-stats");
    for (const [label, value] of [
      ["ATRIBUTO", attack.attribute],
      ["DANO", `${attack.diceCount}d${attack.dieSides}`],
      ["TESTE", bonus],
    ]) {
      const stat = createElement("div", "attack-stat");
      stat.append(
        createElement("span", "attack-stat-label", label),
        createElement("span", "attack-stat-value", value),
      );
      stats.append(stat);
    }

    const footer = createElement("div", "attack-footer");
    footer.append(createElement("span", "attack-test-label", attributeName ?? attack.attribute));
    const roll = createElement("button", "button attack-roll");
    roll.type = "button";
    roll.dataset.rollAttack = attack.id;
    roll.setAttribute(
      "aria-label",
      `Rolar ataque ${attack.name} usando ${attributeName}`,
    );
    const rollIcon = document.createElement("img");
    rollIcon.src = "assets/figma/roll.svg";
    rollIcon.alt = "";
    roll.append(rollIcon, document.createTextNode("Rolar"));
    footer.append(roll);
    row.append(heading, title, stats, footer);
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
  renderRituals(sheet.rituals);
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
    showToast(formatRoll(skill, result), result.natural20 ? "success" : "info");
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
    showToast(
      `${attribute.sigla}: [${dice}] → ${result.selectedDie} +0 = ${result.total}${natural}`,
      result.natural20 ? "success" : "info",
    );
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
    const result = rollAttackTest(
      sheet.attributes[attack.attribute],
      attack.bonus,
      attack.diceCount,
      attack.dieSides,
    );
    const d20Rolls = result.rolls.join(", ");
    const damageRolls = result.damage.rolls.join(" + ");
    const natural = result.natural20 ? " · 20 natural" : "";
    showToast(
      `${attack.name}\nResultado do ataque: [${d20Rolls}] → ${result.selectedDie} ${attack.bonus >= 0 ? "+" : ""}${attack.bonus} = ${result.total}${natural}\nDano: ${attack.diceCount}d${attack.dieSides} [${damageRolls}] = ${result.damage.total}`,
      result.natural20 ? "success" : "info",
    );
    sendRollToMaster(attack.name, result, {
      damage: {
        diceCount: attack.diceCount,
        dieSides: attack.dieSides,
        rolls: result.damage.rolls,
        total: result.damage.total,
      },
    });

    if (discordWebhookUrl) {
      try {
        await sendRollToDiscord({
          webhookUrl: discordWebhookUrl,
          agentName: sheet.agentName || "Agente",
          testName: `${attack.name} — dano ${attack.diceCount}d${attack.dieSides} = ${result.damage.total}`,
          result,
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

function bindAttacks() {
  document.querySelector("#attack-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const nameInput = document.querySelector("#attack-name");
    const diceCountInput = document.querySelector("#attack-dice-count");
    const name = nameInput.value.trim();
    const diceCount = diceCountInput.valueAsNumber;
    const dieSides = Number(document.querySelector("#attack-die-sides").value);
    const bonusInput = document.querySelector("#attack-bonus");
    const bonus = bonusInput.value === "" ? 0 : bonusInput.valueAsNumber;
    if (
      !name ||
      name.length > 100 ||
      !Number.isInteger(diceCount) ||
      diceCount < 1 ||
      diceCount > 20 ||
      !DAMAGE_DIE_SIDES.includes(dieSides) ||
      !Number.isFinite(bonus)
    ) {
      showToast("Confira o nome, os dados de dano e o bônus do ataque.", "error");
      return;
    }

    const sheet = getState();
    const attack = {
      id: createEntryId("attack"),
      name,
      attribute: document.querySelector("#attack-attribute").value,
      diceCount,
      dieSides,
      bonus,
    };
    const saved = commitState(
      { attacks: [...sheet.attacks, attack] },
      "Ataque criado e ficha salva.",
    );
    if (saved) {
      event.currentTarget.reset();
      document.querySelector("#attack-dice-count").value = "1";
      document.querySelector("#attack-bonus").value = "0";
      document.querySelector("#attack-attribute").value = "FOR";
      document.querySelector("#attack-die-sides").value = "6";
    }
  });

  attacksList.addEventListener("click", (event) => {
    const rollButton = event.target.closest("[data-roll-attack]");
    if (rollButton) {
      void handleAttackRoll(rollButton.dataset.rollAttack);
      return;
    }

    const removeButton = event.target.closest("[data-remove-attack]");
    if (removeButton) {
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
  document.querySelector("#ritual-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const nameInput = document.querySelector("#ritual-name");
    const name = nameInput.value.trim();
    const circle = Number(document.querySelector("#ritual-circle").value);
    if (!name || name.length > 100) {
      showToast("Informe um nome de ritual com até 100 caracteres.", "error");
      return;
    }

    const rolls = {};
    for (const { id } of RITUAL_VARIANTS) {
      const diceCount = document.querySelector(`#ritual-${id}-count`).valueAsNumber;
      const dieSides = Number(document.querySelector(`#ritual-${id}-sides`).value);
      if (
        !Number.isInteger(diceCount) ||
        diceCount < 0 ||
        diceCount > 20 ||
        !DAMAGE_DIE_SIDES.includes(dieSides)
      ) {
        showToast(`Confira os dados da forma ${id}.`, "error");
        return;
      }
      rolls[id] = { diceCount, dieSides };
    }

    const sheet = getState();
    const saved = commitState({
      rituals: [
        ...sheet.rituals,
        { id: createEntryId("ritual"), name, circle, rolls },
      ],
    }, "Ritual adicionado e ficha salva.");
    if (saved) {
      event.currentTarget.reset();
    }
  });

  ritualsList.addEventListener("click", (event) => {
    const rollButton = event.target.closest("[data-roll-ritual]");
    if (rollButton && !rollButton.disabled) {
      handleRitualRoll(
        rollButton.dataset.rollRitual,
        rollButton.dataset.ritualVariant,
      );
      return;
    }

    const removeButton = event.target.closest("[data-remove-ritual]");
    if (removeButton) {
      const ritualId = removeButton.dataset.removeRitual;
      collapsedRituals.delete(ritualId);
      const rituals = getState().rituals.filter(
        (ritual) => ritual.id !== ritualId,
      );
      commitState({ rituals }, "Ritual removido e ficha salva.");
    }
  });
}

function handleRitualRoll(ritualId, variantId) {
  const ritual = getState().rituals.find((entry) => entry.id === ritualId);
  const variant = RITUAL_VARIANTS.find((entry) => entry.id === variantId);
  if (!ritual || !variant) {
    showToast("Ritual ou forma de rolagem não encontrados.", "error");
    return;
  }

  const dice = ritual.rolls[variant.id];
  if (dice.diceCount === 0) {
    showToast(`Configure os dados da forma ${variant.label.toLowerCase()}.`, "error");
    return;
  }

  try {
    const result = rollDice(dice.diceCount, dice.dieSides);
    showToast(
      `${ritual.name} — ${variant.label}\nDados: ${dice.diceCount}d${dice.dieSides} [${result.rolls.join(" + ")}]\nTotal: ${result.total}`,
      "info",
    );
    sendRollToMaster(`${ritual.name} — ${variant.label}`, result, {
      diceCount: dice.diceCount,
      dieSides: dice.dieSides,
    });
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
    const removeButton = event.target.closest("[data-remove-ability]");
    if (!removeButton) {
      return;
    }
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
