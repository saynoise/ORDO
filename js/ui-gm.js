import { ATTRIBUTES, CLASSES, SKILLS } from "./data.js";
import {
  calculateBlockReduction,
  calculateDefense,
  calculateDodgeDefense,
  calculateSkillBonus,
} from "./rules.js";
import {
  clearRollHistory,
  loadRollHistory,
  MAX_ROLL_HISTORY_ENTRIES,
  saveRollHistory,
} from "./roll-history.js";
import { initGM } from "./sync.js";

const cardsElement = document.querySelector("#gm-agent-cards");
const rollLogElement = document.querySelector("#gm-roll-log");
const rollClearButton = document.querySelector("#gm-roll-clear");
const inspectDialog = document.querySelector("#gm-inspect-dialog");
const inspectContent = document.querySelector("#gm-inspect-content");
const inspectTitle = document.querySelector("#gm-inspect-title");
let gmSession = null;
let activeSheets = [];
let rollLog = [];
let inspectedSheetId = null;
let toastTimer = null;

function createElement(tag, className = "", text) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function numberOr(value, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function showToast(message, type = "success") {
  const region = document.querySelector("#gm-toast-region");
  const toast = createElement("div", `toast${type === "error" ? " toast-error" : ""}`, message);
  region.replaceChildren(toast);
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toast.remove();
    toastTimer = null;
  }, 3000);
}

try {
  rollLog = loadRollHistory();
} catch (error) {
  const detail = error instanceof Error ? error.message : "Erro inesperado.";
  showToast(`Não foi possível carregar o histórico de rolagens: ${detail}`, "error");
}

function classNameFor(sheet) {
  return CLASSES.find((agentClass) => agentClass.id === sheet.classId)?.nome ??
    "Classe desconhecida";
}

function getVital(sheet, id) {
  const vital = isRecord(sheet.vitals?.[id]) ? sheet.vitals[id] : {};
  return {
    current: numberOr(vital.current),
    max: numberOr(vital.max),
  };
}

function createResourceBar(sheet, id, label) {
  const vital = getVital(sheet, id);
  const row = createElement("div", `gm-resource gm-resource-${id}`);
  const heading = createElement("div", "gm-resource-heading");
  heading.append(
    createElement("span", "", label),
    createElement("strong", "", `${formatNumber(vital.current)} / ${formatNumber(vital.max)}`),
  );
  const track = createElement("div", "gm-resource-track");
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-label", `${label}: ${formatNumber(vital.current)} de ${formatNumber(vital.max)}`);
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", String(Math.max(0, vital.max)));
  track.setAttribute(
    "aria-valuenow",
    String(Math.min(Math.max(0, vital.current), Math.max(0, vital.max))),
  );
  const fill = createElement("span", "gm-resource-fill");
  const percentage = vital.max > 0
    ? Math.max(0, Math.min(100, vital.current / vital.max * 100))
    : 0;
  fill.style.width = `${percentage}%`;
  track.append(fill);
  row.append(heading, track);
  return row;
}

function createConditionBadges(sheet) {
  const pv = getVital(sheet, "pv");
  const san = getVital(sheet, "san");
  const conditions = [];
  if (pv.current <= 0) {
    conditions.push(["Morrendo", "gm-condition-danger"]);
  } else if (pv.max > 0 && pv.current <= pv.max / 2) {
    conditions.push(["Machucado", "gm-condition-warning"]);
  }
  if (san.max > 0 && san.current <= san.max / 2) {
    conditions.push(["Enlouquecendo", "gm-condition-sanity"]);
  }
  const badges = createElement("div", "gm-condition-list");
  if (conditions.length === 0) {
    badges.append(createElement("span", "gm-condition gm-condition-ok", "Estável"));
    return badges;
  }
  for (const [label, className] of conditions) {
    badges.append(createElement("span", `gm-condition ${className}`, label));
  }
  return badges;
}

function renderCard(record) {
  if (!isRecord(record) || !isRecord(record.sheet)) {
    return null;
  }
  const { sheetId, sheet } = record;
  if (typeof sheetId !== "string" || !sheetId) {
    return null;
  }

  const card = createElement("article", "gm-agent-card");
  const header = createElement("div", "gm-agent-card-header");
  const portrait = createElement("div", "gm-agent-portrait");
  const agentName = typeof sheet.agentName === "string" ? sheet.agentName : "";
  if (
    typeof sheet.photo === "string" &&
    /^data:image\/(?:jpeg|png|webp);base64,/.test(sheet.photo)
  ) {
    const image = createElement("img", "gm-agent-photo");
    image.src = sheet.photo;
    image.alt = "";
    portrait.append(image);
  } else {
    const initials = (agentName || "AG")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("");
    portrait.append(createElement("span", "", initials || "AG"));
  }

  const identity = createElement("div", "gm-agent-identity");
  identity.append(
    createElement("h2", "", agentName || "Agente sem nome"),
    createElement("p", "", `${classNameFor(sheet)} · NEX ${numberOr(sheet.nex)}%`),
  );
  header.append(portrait, identity);

  const conditions = createConditionBadges(sheet);
  const resources = createElement("div", "gm-agent-resources");
  resources.append(
    createResourceBar(sheet, "pv", "PV"),
    createResourceBar(sheet, "pe", "PE"),
    createResourceBar(sheet, "san", "SAN"),
  );

  const defenseValues = createElement("div", "gm-defense-values");
  try {
    const stats = [
      ["Defesa", calculateDefense(sheet)],
      ["Bloqueio", calculateBlockReduction(sheet)],
      ["Esquiva", calculateDodgeDefense(sheet)],
    ];
    for (const [label, value] of stats) {
      const stat = createElement("div", "gm-defense-stat");
      stat.append(createElement("span", "", label), createElement("strong", "", formatNumber(value)));
      defenseValues.append(stat);
    }
  } catch {
    defenseValues.append(createElement("span", "gm-derived-error", "Defesas indisponíveis"));
  }

  const footer = createElement("div", "gm-agent-card-footer");
  const idLabel = createElement("code", "gm-sheet-id", `ID ${sheetId}`);
  idLabel.title = sheetId;
  const inspectButton = createElement("button", "button button-subtle", "Espiar");
  inspectButton.type = "button";
  inspectButton.dataset.inspectSheet = sheetId;
  footer.append(idLabel, inspectButton);

  card.append(header, conditions, resources, defenseValues, footer);
  return card;
}

function renderCards(sheets) {
  activeSheets = Array.isArray(sheets) ? sheets : [];
  const cards = activeSheets.map(renderCard).filter(Boolean);
  cardsElement.replaceChildren(
    ...(cards.length > 0
      ? cards
      : [createElement("p", "gm-empty-state", "Nenhum agente conectado à sala.")]),
  );
  if (inspectedSheetId) {
    const selected = activeSheets.find((record) => record.sheetId === inspectedSheetId);
    if (selected) {
      renderInspection(selected);
    } else {
      inspectDialog.close();
      inspectedSheetId = null;
    }
  }
}

function appendDetailSection(parent, title, entries, emptyLabel) {
  const section = createElement("section", "gm-detail-section");
  section.append(createElement("h3", "", title));
  if (entries.length === 0) {
    section.append(createElement("p", "gm-detail-empty", emptyLabel));
  } else {
    const list = createElement("ul", "gm-detail-list");
    for (const entry of entries) {
      list.append(createElement("li", "", entry));
    }
    section.append(list);
  }
  parent.append(section);
}

function renderInspection(record) {
  const sheet = record.sheet;
  inspectTitle.textContent = sheet.agentName || "Agente sem nome";
  inspectContent.replaceChildren();

  const metadata = createElement("p", "gm-inspect-metadata");
  metadata.textContent = [
    classNameFor(sheet),
    `NEX ${numberOr(sheet.nex)}%`,
    sheet.playerName ? `Jogador: ${sheet.playerName}` : "",
    sheet.origin ? `Origem: ${sheet.origin}` : "",
    sheet.path ? `Trilha: ${sheet.path}` : "",
    `ID ${record.sheetId}`,
  ].filter(Boolean).join(" · ");
  inspectContent.append(metadata);

  appendDetailSection(
    inspectContent,
    "Atributos",
    ATTRIBUTES.map((attribute) =>
      `${attribute.sigla}: ${numberOr(sheet.attributes?.[attribute.id])}`),
    "Atributos indisponíveis.",
  );

  appendDetailSection(
    inspectContent,
    "Perícias",
    SKILLS.map((skill) => {
      const skillState = isRecord(sheet.skills?.[skill.id]) ? sheet.skills[skill.id] : {};
      let bonus = 0;
      try {
        bonus = calculateSkillBonus(sheet, skill.id);
      } catch {
        return `${skill.nome} · Treinamento inválido`;
      }
      const training = {
        untrained: "Destreinado",
        trained: "Treinado",
        veteran: "Veterano",
        expert: "Expert",
      }[skillState.training] ?? "Destreinado";
      return `${skill.nome} +${formatNumber(bonus)} · ${training}`;
    }),
    "Nenhuma perícia cadastrada.",
  );

  const inventory = Array.isArray(sheet.inventory)
    ? sheet.inventory.filter(isRecord)
    : [];
  appendDetailSection(
    inspectContent,
    "Inventário",
    inventory.map((item) =>
      `${item.name || "Item sem nome"} · ${formatNumber(numberOr(item.load))} espaços`),
    "Nenhum item no inventário.",
  );

  const rituals = Array.isArray(sheet.rituals)
    ? sheet.rituals.filter(isRecord)
    : [];
  appendDetailSection(
    inspectContent,
    "Rituais",
    rituals.map((ritual) => {
      const circle = ritual.circle ? ` · ${ritual.circle}º círculo` : "";
      return `${ritual.name || "Ritual sem nome"}${circle}`;
    }),
    "Nenhum ritual registrado.",
  );

  const abilities = Array.isArray(sheet.abilities)
    ? sheet.abilities.filter(isRecord)
    : [];
  appendDetailSection(
    inspectContent,
    "Habilidades",
    abilities.map((ability) =>
      `${ability.title || ability.name || "Habilidade"}: ${ability.description || ""}`),
    "Nenhuma habilidade registrada.",
  );

  const attacks = Array.isArray(sheet.attacks)
    ? sheet.attacks.filter(isRecord)
    : [];
  appendDetailSection(
    inspectContent,
    "Ataques",
    attacks.map((attack) =>
      `${attack.name || "Ataque"} · ${attack.diceCount}d${attack.dieSides}`),
    "Nenhum ataque registrado.",
  );
}

function openInspection(sheetId) {
  const record = activeSheets.find((entry) => entry.sheetId === sheetId);
  if (!record) {
    return;
  }
  inspectedSheetId = sheetId;
  renderInspection(record);
  inspectDialog.showModal();
}

function formatRoll(payload) {
  const agent = typeof payload.agentName === "string" && payload.agentName
    ? payload.agentName
    : "Agente";
  const test = typeof payload.testName === "string" ? payload.testName : "Rolagem";
  const rolls = Array.isArray(payload.rolls)
    ? payload.rolls.filter((roll) => typeof roll === "number" && Number.isFinite(roll))
    : [];
  const total = numberOr(payload.total, null);
  let description = `${agent} · ${test}`;
  if (rolls.length > 0) {
    description += ` · [${rolls.join(", ")}]`;
  }
  if (typeof payload.selectedDie === "number") {
    description += ` → ${payload.selectedDie}`;
    if (typeof payload.bonus === "number" && payload.bonus !== 0) {
      description += ` ${payload.bonus > 0 ? "+" : ""}${payload.bonus}`;
    }
  }
  if (total !== null) {
    description += ` = ${formatNumber(total)}`;
  }
  if (payload.natural20 === true) {
    description += " · 20 natural";
  }
  if (payload.critical === true) {
    description += ` · CRÍTICO! dano base x${numberOr(payload.criticalMultiplier, 2)}`;
  }
  if (isRecord(payload.ritual)) {
    const ritual = payload.ritual;
    description += ` · ${ritual.variant} ${ritual.formula}`;
    if (typeof ritual.element === "string" && ritual.element) {
      description += ` · ${ritual.element}`;
    }
    if (typeof ritual.circle === "number") {
      description += ` · ${ritual.circle}º círculo`;
    }
  }
  if (isRecord(payload.damage)) {
    const damage = payload.damage;
    if (isRecord(damage.base)) {
      const baseRolls = Array.isArray(damage.base.rolls)
        ? damage.base.rolls.join(" + ")
        : "";
      description += ` · Dano base ${damage.base.formula}${damage.damageType ? ` ${damage.damageType}` : ""}${baseRolls ? ` [${baseRolls}]` : ""} = ${numberOr(damage.base.total)}`;
      if (numberOr(damage.attributeBonus) !== 0) {
        description += ` · Atributo ${damage.attribute} +${numberOr(damage.attributeBonus)}`;
      }
      if (Array.isArray(damage.extras)) {
        for (const extra of damage.extras) {
          if (isRecord(extra)) {
            const extraRolls = Array.isArray(extra.rolls) ? extra.rolls.join(" + ") : "";
            description += ` · Extra ${extra.damageType || ""} ${extra.formula}${extraRolls ? ` [${extraRolls}]` : ""} = ${numberOr(extra.total)}`;
          }
        }
      }
      description += ` · Dano total = ${numberOr(damage.total)}`;
    } else {
      const damageRolls = Array.isArray(damage.rolls) ? damage.rolls.join(" + ") : "";
      description += ` · Dano ${damage.diceCount}d${damage.dieSides} [${damageRolls}] = ${numberOr(damage.total)}`;
    }
  } else if (
    !isRecord(payload.ritual) &&
    typeof payload.diceCount === "number" &&
    typeof payload.dieSides === "number" &&
    payload.diceCount > 0
  ) {
    description += ` · ${payload.diceCount}d${payload.dieSides}`;
  }
  return description;
}

function renderRollLog() {
  document.querySelector("#gm-roll-count").textContent = String(rollLog.length);
  rollClearButton.disabled = rollLog.length === 0;
  if (rollLog.length === 0) {
    rollLogElement.replaceChildren(
      createElement("li", "gm-empty-state", "As rolagens da mesa aparecerão aqui."),
    );
    return;
  }
  rollLogElement.replaceChildren(...rollLog.map((entry) => {
    const item = createElement("li", "gm-roll-entry");
    const time = new Date(entry.timestamp);
    const timeLabel = Number.isNaN(time.getTime())
      ? "--:--"
      : time.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    item.append(
      createElement("time", "", timeLabel),
      createElement("span", "", formatRoll(entry)),
    );
    return item;
  }));
}

function clearRollLog() {
  if (rollLog.length === 0) {
    return;
  }
  if (!window.confirm("Limpar o histórico de rolagens deste Painel do Mestre? Isso não altera o histórico salvo na ficha do jogador.")) {
    return;
  }

  try {
    clearRollHistory();
    rollLog = [];
    renderRollLog();
    showToast("Histórico de rolagens do Mestre limpo.");
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Erro inesperado.";
    showToast(`Não foi possível limpar o histórico de rolagens: ${detail}`, "error");
  }
}

function handleRoll(payload) {
  if (!isRecord(payload)) {
    return;
  }
  rollLog.unshift({
    ...payload,
    timestamp: typeof payload.timestamp === "string"
      ? payload.timestamp
      : new Date().toISOString(),
  });
  rollLog = rollLog.slice(0, MAX_ROLL_HISTORY_ENTRIES);
  renderRollLog();
  try {
    saveRollHistory(rollLog);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Erro inesperado.";
    showToast(`Rolagem recebida, mas não foi possível salvar o histórico: ${detail}`, "error");
  }
}

function updateRoomStatus({ state, roomId = "", connectedCount = 0, message = "" }) {
  const status = document.querySelector("#gm-status");
  const count = document.querySelector("#gm-agent-count");
  const room = document.querySelector("#gm-room");
  const roomCode = document.querySelector("#gm-room-code");
  const openButton = document.querySelector("#gm-open-room");
  const isOpen = state === "open" || state === "connecting";
  const labels = {
    connecting: "Abrindo sala…",
    open: "Sala aberta",
    disconnected: "Sinalização desconectada",
    error: "Erro na sala",
    closed: "Sala fechada",
  };
  status.textContent = message ? `${labels[state] ?? state}: ${message}` : labels[state] ?? state;
  status.classList.toggle("is-connected", state === "open");
  count.textContent = `${connectedCount} ${connectedCount === 1 ? "agente conectado" : "agentes conectados"}`;
  room.hidden = !roomId || !isOpen;
  roomCode.textContent = roomId;
  openButton.textContent = gmSession ? "Fechar Sala" : "Abrir Sala";
}

function bindRoomControls() {
  rollClearButton.addEventListener("click", clearRollLog);

  document.querySelector("#gm-open-room").addEventListener("click", () => {
    if (gmSession) {
      gmSession.close();
      gmSession = null;
      renderCards([]);
      updateRoomStatus({ state: "closed" });
      return;
    }
    try {
      gmSession = initGM({
        onSheets: renderCards,
        onRoll: handleRoll,
        onStatus: updateRoomStatus,
      });
    } catch (error) {
      updateRoomStatus({
        state: "error",
        message: error instanceof Error ? error.message : "Não foi possível abrir a sala.",
      });
    }
  });

  document.querySelector("#gm-copy-code").addEventListener("click", async () => {
    const roomCode = document.querySelector("#gm-room-code").textContent;
    try {
      await navigator.clipboard.writeText(roomCode);
      showToast("Código da sala copiado.");
    } catch {
      showToast("Não foi possível copiar. Selecione e copie o código manualmente.", "error");
    }
  });

  cardsElement.addEventListener("click", (event) => {
    const button = event.target.closest("[data-inspect-sheet]");
    if (button) {
      openInspection(button.dataset.inspectSheet);
    }
  });

  document.querySelector("#gm-inspect-close").addEventListener("click", () => {
    inspectDialog.close();
  });
  inspectDialog.addEventListener("close", () => {
    inspectedSheetId = null;
  });
  window.addEventListener("pagehide", () => gmSession?.close(), { once: true });
}

bindRoomControls();
renderCards([]);
renderRollLog();
