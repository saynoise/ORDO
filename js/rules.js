import { CLASSES, SKILLS, TRAINING_BONUS } from "./data.js";

const BASE_DEFENSE = 10;
const BASE_MOVEMENT = 9;
const OVERLOADED_MOVEMENT_PENALTY = 3;

function assertSheet(sheet) {
  if (sheet === null || typeof sheet !== "object" || Array.isArray(sheet)) {
    throw new TypeError("The character sheet state must be an object.");
  }
}

function getRecord(parent, key, label) {
  const value = parent[key];
  if (value === undefined) {
    return {};
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
  return value;
}

function getNumber(value, label, fallback = 0) {
  const resolvedValue = value === undefined ? fallback : value;
  if (typeof resolvedValue !== "number" || !Number.isFinite(resolvedValue)) {
    throw new TypeError(`${label} must be a finite number.`);
  }
  return resolvedValue;
}

function getNonNegativeNumber(value, label, fallback = 0) {
  const result = getNumber(value, label, fallback);
  if (result < 0) {
    throw new RangeError(`${label} cannot be negative.`);
  }
  return result;
}

function getAttribute(sheet, attributeId) {
  const attributes = getRecord(sheet, "attributes", "Attributes");
  return getNonNegativeNumber(attributes[attributeId], `Attribute ${attributeId}`);
}

function getBonus(sheet, bonusId) {
  const bonuses = getRecord(sheet, "bonuses", "Bonuses");
  return getNumber(bonuses[bonusId], `Bonus ${bonusId}`);
}

export function calculateSkillBonus(sheet, skillId) {
  assertSheet(sheet);
  const skill = SKILLS.find((entry) => entry.id === skillId);
  if (!skill) {
    throw new RangeError(`Unknown skill: ${skillId}`);
  }

  const skills = getRecord(sheet, "skills", "Skills");
  const skillState = getRecord(skills, skillId, `Skill ${skillId}`);
  const training = skillState.training ?? "untrained";
  if (!Object.hasOwn(TRAINING_BONUS, training)) {
    throw new RangeError(`Unknown training level for ${skillId}: ${training}`);
  }

  return TRAINING_BONUS[training] +
    getNumber(skillState.otherBonus, `Other bonus for ${skillId}`);
}

export function calculateDefense(sheet) {
  assertSheet(sheet);
  return BASE_DEFENSE + getAttribute(sheet, "AGI") + getBonus(sheet, "defense");
}

export function calculateBlockReduction(sheet) {
  assertSheet(sheet);
  return calculateSkillBonus(sheet, "fortitude") + getBonus(sheet, "block");
}

export function calculateDodgeDefense(sheet) {
  assertSheet(sheet);
  return calculateDefense(sheet) +
    calculateSkillBonus(sheet, "reflexos") +
    getBonus(sheet, "dodge");
}

export function calculateMovement(sheet) {
  assertSheet(sheet);
  const carriedLoad = getNonNegativeNumber(sheet.carriedLoad, "Carried load");
  const overloaded = carriedLoad > calculateLoadLimit(sheet);
  const penalty = overloaded ? OVERLOADED_MOVEMENT_PENALTY : 0;
  return Math.max(
    0,
    BASE_MOVEMENT + getBonus(sheet, "movement") - penalty,
  );
}

export function calculateLoadLimit(sheet) {
  assertSheet(sheet);
  const strength = getAttribute(sheet, "FOR");
  return strength === 0 ? 2 : strength * 5;
}

export function calculatePePerTurnLimit(sheet) {
  assertSheet(sheet);
  const nex = getNonNegativeNumber(sheet.nex, "NEX");
  if (nex > 99) {
    throw new RangeError("NEX cannot exceed 99.");
  }
  return Math.ceil(nex / 5);
}

export function calculateRitualDT(sheet, bonusOutros = 0) {
  assertSheet(sheet);
  return 10 +
    calculatePePerTurnLimit(sheet) +
    getAttribute(sheet, "PRE") +
    getNumber(bonusOutros, "Other ritual difficulty bonus");
}

export function calculateStatusMaximos(sheet) {
  assertSheet(sheet);
  const agentClass = CLASSES.find((entry) => entry.id === sheet.classId);
  if (!agentClass) {
    throw new RangeError(`Unknown class: ${sheet.classId}`);
  }

  const nex = getNonNegativeNumber(sheet.nex, "NEX");
  if (!Number.isInteger(nex) || nex < 5 || nex > 99) {
    throw new RangeError("NEX must be an integer between 5 and 99.");
  }
  const niveisExtras = nex === 99
    ? 19
    : Math.max(0, Math.floor(nex / 5) - 1);
  const totalLevels = 1 + niveisExtras;

  function calculateMaximum(statusId) {
    const progression = agentClass.progression[statusId];
    const attributeBonus = progression.attribute
      ? getAttribute(sheet, progression.attribute) * totalLevels
      : 0;
    return Math.max(
      0,
      progression.initial +
        progression.perLevel * niveisExtras +
        attributeBonus +
        getBonus(sheet, `${statusId}Bonus`),
    );
  }

  return {
    pvMax: calculateMaximum("pv"),
    peMax: calculateMaximum("pe"),
    sanMax: calculateMaximum("san"),
  };
}
