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

export const CLASSES = freezeRecords([
  { id: "combatente", nome: "Combatente" },
  { id: "especialista", nome: "Especialista" },
  { id: "ocultista", nome: "Ocultista" },
]);

export const TRAINING_BONUS = Object.freeze({
  untrained: 0,
  trained: 5,
  veteran: 10,
  expert: 15,
});
