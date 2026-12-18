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

export async function sendRollToDiscord(
  { webhookUrl, agentName, testName, result },
  fetchImplementation = globalThis.fetch,
) {
  const endpoint = validateDiscordWebhookUrl(webhookUrl);
  const agent = validateText(agentName, "Agent name");
  const test = validateText(testName, "Test name");
  const roll = validateRollResult(result);

  if (typeof fetchImplementation !== "function") {
    throw new TypeError("A fetch implementation is required.");
  }

  const payload = {
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: "Resultado de rolagem",
        description: `${agent} — ${test}`,
        color: roll.natural20 ? 0x2ecc71 : 0x5865f2,
        fields: [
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
        ],
        timestamp: new Date().toISOString(),
      },
    ],
  };

  const response = await fetchImplementation(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const details = (await response.text()).slice(0, 500);
    throw new Error(
      `Discord webhook request failed with HTTP ${response.status}${details ? `: ${details}` : ""}`,
    );
  }

  return response;
}
