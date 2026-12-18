# ORDO — Ficha Web de Ordem Paranormal RPG

## Visão Geral
Aplicação web estática (hospedada no GitHub Pages) para gerenciamento de fichas de agentes de Ordem Paranormal RPG, com duas interfaces independentes:
- `index.html`: Ficha completa do Jogador.
- `mestre.html`: Painel (dashboard) em tempo real para o Mestre.

## Stack e Restrições
- **Front-end puro:** HTML5, CSS3 (ou Tailwind CSS) e JavaScript (ES Modules). Não introduzir frameworks pesados nem build steps complexos (o projeto deve rodar direto no GitHub Pages sem servidor back-end).
- **Persistência:** `localStorage` como salvamento automático local + Exportação/Importação de JSON para backup/compartilhamento.
- **Integrações client-side:**
  - Envio de rolagens para o Discord via Webhook (`fetch` POST com embed).
  - Sincronização P2P em tempo real opcional (ex.: PeerJS / WebRTC) entre jogador e mestre.
- **Segurança:** Nunca hardcodar URLs de Webhook do Discord ou chaves privadas no código (repositório público).

## Arquitetura de Pastas
- `index.html` / `mestre.html`: Estrutura semântica apenas (sem lógica JS inline).
- `css/style.css`: Estilos e variáveis de tema compartilhados entre as duas interfaces.
- `js/data.js`: Catálogos estáticos do sistema (perícias, atributos, origens, trilhas). Fácil de editar sem mexer em HTML.
- `js/state.js`: Modelo único de dados da ficha (fonte única da verdade) + funções de `localStorage` e JSON.
- `js/rules.js`: Funções puras de cálculo (PV, PE, SAN, Defesa, carga, bônus de perícia). Sem manipulação de DOM.
- `js/dice.js`: Lógica de rolagem de dados (Nd20 pegando o maior quando atributo > 0, ou 2d20 pegando o menor quando atributo = 0, somando bônus).
- `js/discord.js`: Formatação de embeds e envio via Webhook.
- `js/sync.js`: Comunicação em tempo real entre jogador e mestre.
- `js/ui-player.js` / `js/ui-gm.js`: Renderização e event listeners exclusivos de cada tela.

## Convenções de Código e Colaboração
- Mantenha a lógica de negócio (`rules.js`, `dice.js`, `state.js`) 100% desacoplada da interface (`ui-*.js`).
- Sempre que sugerir uma nova perícia, ritual ou mecânica, adicione os dados em `js/data.js` e faça a UI renderizar dinamicamente.
- Ao ajudar com bugs ou refatorações, prefira explicar o raciocínio e sugerir trechos pontuais e modulares em vez de reescrever arquivos inteiros.
