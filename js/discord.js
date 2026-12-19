import { parseDamageFormula } from "./dice.js";

const DISCORD_WEBHOOK_HOSTS = new Set(["discord.com", "discordapp.com"]);
const WEBHOOK_PATH = /^\/api\/webhooks\/\d+\/[^/]+\/?$/;
const MAX_DISCORD_TEXT_LENGTH = 256;

function validateText(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty string.`);
  }
  if (value.length > MAX_DISCORD_TEXT_LENGTH) {
    throw new RangeError(`${label} cannot exceed ${MAX_DISCORD_TEXT_LENGTH} characters.`);
  }
  return value.trim();
}

export function validateDiscordWebhookUrl(value) {
  if (typeof value !== "string") {
    throw new TypeError("Webhook URL must be a string.");
  }

  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    !DISCORD_WEBHOOK_HOSTS.has(url.hostname) ||
    !WEBHOOK_PATH.test(url.pathname) ||
    url.username !== "" ||
    url.password !== "" ||
    url.hash !== ""
  ) {
    throw new TypeError("URL must be a valid HTTPS Discord webhook URL.");
  }

  return url.toString();
}

function validateRollResult(result) {
  if (result === null || typeof result !== "object" || Array.isArray(result)) {
    throw new TypeError("Roll result must be an object.");
  }

  const { rolls, selectedDie, bonus, total, natural20 } = result;
  if (
    !Array.isArray(rolls) ||
    rolls.length === 0 ||
    rolls.some((roll) => !Number.isInteger(roll) || roll < 1 || roll > 20)
  ) {
    throw new TypeError("Roll result must contain one or more valid d20 results.");
  }
  if (!rolls.includes(selectedDie)) {
    throw new TypeError("Selected die must be one of the rolled results.");
  }
  if (typeof bonus !== "number" || !Number.isFinite(bonus)) {
    throw new TypeError("Roll bonus must be a finite number.");
  }
  if (total !== selectedDie + bonus) {
    throw new TypeError("Roll total must equal the selected die plus the bonus.");
  }
  if (natural20 !== (selectedDie === 20)) {
    throw new TypeError("Natural 20 flag does not match the selected die.");
  }

  return { rolls, selectedDie, bonus, total, natural20 };
}

async function postDiscordEmbed(endpoint, embed, fetchImplementation) {
  if (typeof fetchImplementation !== "function") {
    throw new TypeError("A fetch implementation is required.");
  }
  const response = await fetchImplementation(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      allowed_mentions: { parse: [] },
      embeds: [embed],
    }),
  });
  if (!response.ok) {
    const responseDetails = (await response.text()).slice(0, 500);
    throw new Error(
      `Discord webhook request failed with HTTP ${response.status}${responseDetails ? `: ${responseDetails}` : ""}`,
    );
  }
  return response;
}

export async function sendRollToDiscord(
  { webhookUrl, agentName, testName, result, details },
  fetchImplementation = globalThis.fetch,
) {
  const endpoint = validateDiscordWebhookUrl(webhookUrl);
  const agent = validateText(agentName, "Agent name");
  const test = validateText(testName, "Test name");
  const roll = validateRollResult(result);
  if (
    details !== undefined &&
    (details === null || typeof details !== "object" || Array.isArray(details))
  ) {
    throw new TypeError("Roll details must be an object.");
  }

  const fields = [
    { name: "Dados rolados", value: roll.rolls.join(", "), inline: true },
    { name: "Dado escolhido", value: String(roll.selectedDie), inline: true },
    {
      name: "Bônus",
      value: `${roll.bonus >= 0 ? "+" : ""}${roll.bonus}`,
      inline: true,
    },
    { name: "Total", value: String(roll.total), inline: true },
    {
      name: "20 natural",
      value: roll.natural20 ? "Sim" : "Não",
      inline: true,
    },
  ];
  const isCritical = details?.critical === true;
  if (details) {
    if (
      typeof details.critical !== "boolean" ||
      typeof details.damageTotal !== "number" ||
      !Number.isFinite(details.damageTotal)
    ) {
      throw new TypeError("Attack roll details must include critical and damage total.");
    }
    const criticalThreshold = details.criticalThreshold;
    const criticalMultiplier = details.criticalMultiplier;
    if (
      !Number.isInteger(criticalThreshold) ||
      criticalThreshold < 1 ||
      criticalThreshold > 20 ||
      !Number.isSafeInteger(criticalMultiplier) ||
      criticalMultiplier < 2
    ) {
      throw new RangeError("Attack roll critical settings are invalid.");
    }
    fields.push(
      {
        name: "Crítico",
        value: isCritical
          ? `SIM — margem ${criticalThreshold}, dano base x${criticalMultiplier}`
          : `Não (margem ${criticalThreshold})`,
        inline: false,
      },
      { name: "Dano total", value: String(details.damageTotal), inline: true },
    );
    if (typeof details.damageType === "string" && details.damageType.trim()) {
      fields.push({
        name: "Tipo de dano",
        value: details.damageType.trim().slice(0, 100),
        inline: true,
      });
    }
  }

  return postDiscordEmbed(endpoint, {
    title: isCritical ? "ACERTO CRÍTICO" : "Resultado de rolagem",
    description: `${agent} — ${test}`,
    color: isCritical ? 0xef5262 : roll.natural20 ? 0x2ecc71 : 0x5865f2,
    fields,
    timestamp: new Date().toISOString(),
  }, fetchImplementation);
}

export async function sendRitualRollToDiscord(
  {
    webhookUrl,
    agentName,
    ritualName,
    variant,
    element,
    circle,
    formula,
    rolls,
    total,
  },
  fetchImplementation = globalThis.fetch,
) {
  const endpoint = validateDiscordWebhookUrl(webhookUrl);
  const agent = validateText(agentName, "Agent name");
  const name = validateText(ritualName, "Ritual name");
  const form = validateText(formula, "Ritual formula");
  const variantName = validateText(variant, "Ritual version");
  const parsed = parseDamageFormula(form);
  if (
    !Array.isArray(rolls) ||
    rolls.length !== parsed.diceCount ||
    rolls.some((roll) =>
      !Number.isInteger(roll) ||
      roll < 1 ||
      (parsed.dieSides > 0 && roll > parsed.dieSides)
    )
  ) {
    throw new TypeError("Ritual roll values do not match the damage formula.");
  }
  if (
    typeof total !== "number" ||
    !Number.isSafeInteger(total) ||
    total !== rolls.reduce((sum, roll) => sum + roll, parsed.flat)
  ) {
    throw new TypeError("Ritual total does not match the roll values.");
  }
  if (typeof circle !== "number" || !Number.isInteger(circle) || circle < 1 || circle > 4) {
    throw new RangeError("Ritual circle must be between 1 and 4.");
  }

  return postDiscordEmbed(endpoint, {
    title: "Rolagem de ritual",
    description: `${agent} — ${name} · ${variantName}`,
    color: 0x5865f2,
    fields: [
      { name: "Fórmula", value: form, inline: true },
      { name: "Dados rolados", value: rolls.length > 0 ? rolls.join(" + ") : "Sem dados", inline: true },
      { name: "Resultado final", value: String(total), inline: true },
      { name: "Elemento", value: element || "Não definido", inline: true },
      { name: "Círculo", value: `${circle}º`, inline: true },
    ],
    timestamp: new Date().toISOString(),
  }, fetchImplementation);
}
