function freezeRecords(records) {
  return Object.freeze(records.map((record) => Object.freeze(record)));
}

export const ATTRIBUTES = freezeRecords([
  { id: "AGI", nome: "Agilidade", sigla: "AGI" },
  { id: "FOR", nome: "Força", sigla: "FOR" },
  { id: "INT", nome: "Intelecto", sigla: "INT" },
  { id: "PRE", nome: "Presença", sigla: "PRE" },
  { id: "VIG", nome: "Vigor", sigla: "VIG" },
]);

export const SKILLS = freezeRecords([
  { id: "acrobacia", nome: "Acrobacia", atributoBase: "AGI", exigeTreino: false },
  { id: "adestramento", nome: "Adestramento", atributoBase: "PRE", exigeTreino: true },
  { id: "artes", nome: "Artes", atributoBase: "PRE", exigeTreino: true },
  { id: "atletismo", nome: "Atletismo", atributoBase: "FOR", exigeTreino: false },
  { id: "atualidades", nome: "Atualidades", atributoBase: "INT", exigeTreino: false },
  { id: "ciencias", nome: "Ciências", atributoBase: "INT", exigeTreino: true },
  { id: "crime", nome: "Crime", atributoBase: "AGI", exigeTreino: true },
  { id: "diplomacia", nome: "Diplomacia", atributoBase: "PRE", exigeTreino: false },
  { id: "enganacao", nome: "Enganação", atributoBase: "PRE", exigeTreino: false },
  { id: "fortitude", nome: "Fortitude", atributoBase: "VIG", exigeTreino: false },
  { id: "furtividade", nome: "Furtividade", atributoBase: "AGI", exigeTreino: false },
  { id: "iniciativa", nome: "Iniciativa", atributoBase: "AGI", exigeTreino: false },
  { id: "intimidacao", nome: "Intimidação", atributoBase: "PRE", exigeTreino: false },
  { id: "intuicao", nome: "Intuição", atributoBase: "PRE", exigeTreino: false },
  { id: "investigacao", nome: "Investigação", atributoBase: "INT", exigeTreino: false },
  { id: "luta", nome: "Luta", atributoBase: "FOR", exigeTreino: false },
  { id: "medicina", nome: "Medicina", atributoBase: "INT", exigeTreino: false },
  { id: "ocultismo", nome: "Ocultismo", atributoBase: "INT", exigeTreino: true },
  { id: "percepcao", nome: "Percepção", atributoBase: "PRE", exigeTreino: false },
  { id: "pilotagem", nome: "Pilotagem", atributoBase: "AGI", exigeTreino: true },
  { id: "pontaria", nome: "Pontaria", atributoBase: "AGI", exigeTreino: false },
  { id: "profissao", nome: "Profissão", atributoBase: "INT", exigeTreino: true },
  { id: "reflexos", nome: "Reflexos", atributoBase: "AGI", exigeTreino: false },
  { id: "religiao", nome: "Religião", atributoBase: "PRE", exigeTreino: true },
  { id: "sobrevivencia", nome: "Sobrevivência", atributoBase: "INT", exigeTreino: false },
  { id: "tatica", nome: "Tática", atributoBase: "INT", exigeTreino: true },
  { id: "tecnologia", nome: "Tecnologia", atributoBase: "INT", exigeTreino: true },
  { id: "vontade", nome: "Vontade", atributoBase: "PRE", exigeTreino: false },
]);

export const RITUAL_ELEMENTS = freezeRecords([
  { id: "conhecimento", nome: "Conhecimento" },
  { id: "sangue", nome: "Sangue" },
  { id: "morte", nome: "Morte" },
  { id: "energia", nome: "Energia" },
  { id: "medo", nome: "Medo" },
]);

export const RITUAL_EXECUTIONS = Object.freeze([
  "Padrão",
  "Movimento",
  "Completa",
  "Reação",
  "Livre",
]);

export const RITUAL_RANGES = Object.freeze([
  "Pessoal",
  "Toque",
  "Curto",
  "Médio",
  "Longo",
  "Extremo",
]);

export const RITUAL_DURATIONS = Object.freeze([
  "Instantânea",
  "Cena",
  "Sustentada",
]);

export const CLASSES = freezeRecords([
  {
    id: "combatente",
    nome: "Combatente",
    progression: Object.freeze({
      pv: Object.freeze({ initial: 20, perLevel: 4, attribute: "VIG" }),
      pe: Object.freeze({ initial: 2, perLevel: 2, attribute: "PRE" }),
      san: Object.freeze({ initial: 12, perLevel: 3 }),
    }),
  },
  {
    id: "especialista",
    nome: "Especialista",
    progression: Object.freeze({
      pv: Object.freeze({ initial: 16, perLevel: 3, attribute: "VIG" }),
      pe: Object.freeze({ initial: 3, perLevel: 3, attribute: "PRE" }),
      san: Object.freeze({ initial: 16, perLevel: 4 }),
    }),
  },
  {
    id: "ocultista",
    nome: "Ocultista",
    progression: Object.freeze({
      pv: Object.freeze({ initial: 12, perLevel: 2, attribute: "VIG" }),
      pe: Object.freeze({ initial: 4, perLevel: 4, attribute: "PRE" }),
      san: Object.freeze({ initial: 20, perLevel: 5 }),
    }),
  },
]);

export const TRAINING_BONUS = Object.freeze({
  untrained: 0,
  trained: 5,
  veteran: 10,
  expert: 15,
});
