import { SKILLS } from "./data.js";
import { calculateSkillBonus } from "./rules.js";

export const DAMAGE_DIE_SIDES = Object.freeze([4, 6, 8, 10, 12, 20]);

function validateAttribute(attribute) {
  if (!Number.isSafeInteger(attribute) || attribute < 0) {
    throw new RangeError("Attribute must be a non-negative integer.");
  }
}

function validateBonus(bonus) {
  if (typeof bonus !== "number" || !Number.isFinite(bonus)) {
    throw new TypeError("Bonus must be a finite number.");
  }
}

function rollD20(random) {
  const value = random();
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value >= 1
  ) {
    throw new RangeError("Random source must return a number in [0, 1).");
  }
  return Math.floor(value * 20) + 1;
}

function rollDamageDie(sides, random) {
  const value = random();
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value >= 1
  ) {
    throw new RangeError("Random source must return a number in [0, 1).");
  }
  return Math.floor(value * sides) + 1;
}

function validateDice(diceCount, dieSides) {
  if (
    !Number.isSafeInteger(diceCount) ||
    diceCount < 1 ||
    diceCount > 20
  ) {
    throw new RangeError("Dice count must be an integer between 1 and 20.");
  }
  if (!DAMAGE_DIE_SIDES.includes(dieSides)) {
    throw new RangeError("Die sides must be one of the supported die sizes.");
  }
}

export function rollDice(diceCount, dieSides, random = Math.random) {
  validateDice(diceCount, dieSides);
  if (typeof random !== "function") {
    throw new TypeError("Random source must be a function.");
  }

  const rolls = Array.from(
    { length: diceCount },
    () => rollDamageDie(dieSides, random),
  );
  return {
    rolls,
    sides: dieSides,
    total: rolls.reduce((sum, roll) => sum + roll, 0),
  };
}

export function rollTest(attribute, bonus = 0, random = Math.random) {
  validateAttribute(attribute);
  validateBonus(bonus);
  if (typeof random !== "function") {
    throw new TypeError("Random source must be a function.");
  }

  const diceCount = attribute === 0 ? 2 : attribute;
  const rolls = Array.from({ length: diceCount }, () => rollD20(random));
  const selectedDie = attribute === 0
    ? rolls.reduce((lowest, roll) => Math.min(lowest, roll))
    : rolls.reduce((highest, roll) => Math.max(highest, roll));

  return {
    rolls,
    selectedDie,
    bonus,
    total: selectedDie + bonus,
    natural20: selectedDie === 20,
  };
}

export function rollAttackTest(
  attribute,
  bonus = 0,
  damageDiceCount = 1,
  damageDieSides = 6,
  random = Math.random,
) {
  validateDice(damageDiceCount, damageDieSides);
  const test = rollTest(attribute, bonus, random);
  return {
    ...test,
    damage: rollDice(damageDiceCount, damageDieSides, random),
  };
}

export function rollSkillTest(sheet, skillId, random = Math.random) {
  if (sheet === null || typeof sheet !== "object" || Array.isArray(sheet)) {
    throw new TypeError("The character sheet state must be an object.");
  }

  const skill = SKILLS.find((entry) => entry.id === skillId);
  if (!skill) {
    throw new RangeError(`Unknown skill: ${skillId}`);
  }

  const attributes = sheet.attributes === undefined ? {} : sheet.attributes;
  if (
    attributes === null ||
    typeof attributes !== "object" ||
    Array.isArray(attributes)
  ) {
    throw new TypeError("Attributes must be an object.");
  }

  const attribute = attributes[skill.atributoBase] ?? 0;
  const bonus = calculateSkillBonus(sheet, skillId);
  return rollTest(attribute, bonus, random);
}
