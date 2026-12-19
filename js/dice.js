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

export function parseDamageFormula(formula) {
  if (typeof formula !== "string") {
    throw new TypeError("Damage formula must be a string.");
  }

  const normalizedFormula = formula.trim().toLowerCase();
  const diceMatch = normalizedFormula.match(/^(\d+)d(\d+)$/);
  if (diceMatch) {
    const diceCount = Number(diceMatch[1]);
    const dieSides = Number(diceMatch[2]);
    validateDice(diceCount, dieSides);
    return { formula: normalizedFormula, diceCount, dieSides, flat: 0 };
  }

  if (/^\d+$/.test(normalizedFormula)) {
    const flat = Number(normalizedFormula);
    if (!Number.isSafeInteger(flat)) {
      throw new RangeError("Flat damage must be a safe integer.");
    }
    return { formula: normalizedFormula, diceCount: 0, dieSides: 0, flat };
  }

  throw new TypeError("Damage formula must be a number or dice expression such as 2d6.");
}

export function rollDamageFormula(formula, multiplier = 1, random = Math.random) {
  const parsed = parseDamageFormula(formula);
  if (!Number.isSafeInteger(multiplier) || multiplier < 1) {
    throw new RangeError("Damage multiplier must be a positive safe integer.");
  }
  if (typeof random !== "function") {
    throw new TypeError("Random source must be a function.");
  }

  const diceCount = parsed.diceCount * multiplier;
  if (!Number.isSafeInteger(diceCount) || diceCount > 200) {
    throw new RangeError("Critical damage cannot exceed 200 dice.");
  }
  const rolls = parsed.dieSides === 0
    ? []
    : Array.from({ length: diceCount }, () => rollDamageDie(parsed.dieSides, random));
  return {
    formula: parsed.formula,
    rolls,
    diceCount,
    dieSides: parsed.dieSides,
    flat: parsed.flat,
    total: rolls.reduce((sum, roll) => sum + roll, parsed.flat),
  };
}

export function rollAttackDamage({
  baseFormula,
  critical = false,
  criticalMultiplier = 2,
  attributeBonus = 0,
  extraDamage = [],
}, random = Math.random) {
  if (typeof critical !== "boolean") {
    throw new TypeError("Critical flag must be a boolean.");
  }
  if (typeof attributeBonus !== "number" || !Number.isFinite(attributeBonus)) {
    throw new TypeError("Damage attribute bonus must be a finite number.");
  }
  if (!Array.isArray(extraDamage)) {
    throw new TypeError("Extra damage must be an array.");
  }

  const base = rollDamageFormula(
    baseFormula,
    critical ? criticalMultiplier : 1,
    random,
  );
  const extras = extraDamage.map((extra) => {
    if (extra === null || typeof extra !== "object" || Array.isArray(extra)) {
      throw new TypeError("Each extra damage entry must be an object.");
    }
    const roll = rollDamageFormula(extra.formula, 1, random);
    return {
      ...roll,
      damageType: typeof extra.damageType === "string" ? extra.damageType.trim() : "",
    };
  });
  const total = base.total + attributeBonus +
    extras.reduce((sum, extra) => sum + extra.total, 0);
  if (!Number.isSafeInteger(total)) {
    throw new RangeError("Total attack damage must be a safe integer.");
  }

  return { base, attributeBonus, extras, total };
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
