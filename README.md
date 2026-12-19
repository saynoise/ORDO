# ORDO — Ficha digital de agente

**Versão atual: 1.9.0**

Ficha web estática para organizar personagens de **Ordem Paranormal RPG**. O projeto usa HTML, CSS e JavaScript nativo, sem etapa de build ou servidor de aplicação.

> Projeto independente feito por fãs; não é afiliado nem endossado pelos criadores de Ordem Paranormal RPG.

## Recursos

- Cadastro de agente, classe, trilha, NEX e atributos.
- Múltiplas fichas locais com alternância, criação, duplicação, exclusão protegida e migração automática do formato anterior.
- Registro do nome do jogador, origem do agente e nome da campanha.
- Atributos editáveis com bloqueio e rolagem direta ao clicar quando bloqueados.
- Acompanhamento de PV, PE e SAN, com resumo de defesa, bloqueio, esquiva e outros valores derivados.
- Cálculo automático dos máximos de PV, PE e SAN por classe, NEX e atributos, com bônus extras configuráveis.
- Edição direta dos valores atuais de PV, PE e SAN, com botão individual para restaurar cada recurso ao máximo.
- Edição manual dos máximos de PV, PE e SAN.
- Nome do agente exibido no painel de atributos.
- Perícias em tabela compacta, com busca, treinamento destacado, bônus adicionais e rolagens pelo nome ou pelo botão.
- Abas de combate, habilidades, rituais e inventário em um painel lateral.
- Formulários de criação nessas abas recolhidos até o jogador solicitar sua abertura.
- Criação de ataques com atributo de teste, bônus e dados de dano configuráveis.
- Cadastro de habilidades com título e descrição.
- Rituais com dados configuráveis para as formas normal, discente e verdadeira, rolagens individuais e opção de recolher os detalhes.
- Salvamento automático no armazenamento local do navegador.
- Importação e exportação da ficha em JSON.
- Foto do personagem redimensionada e comprimida antes de ser salva.
- Envio opcional das rolagens para um webhook do Discord.
- Layout responsivo com tema escuro.

## Como executar

Como o projeto usa módulos JavaScript, abra-o por um servidor HTTP local, não diretamente por `file://`.

1. Na pasta do projeto, inicie o servidor:

   ```powershell
   py -m http.server 8000
   ```

2. Acesse <http://localhost:8000> no navegador.

O projeto também pode ser publicado no GitHub Pages configurando a branch `main` e a pasta raiz como origem de publicação.

## Dados e privacidade

As fichas são salvas no `localStorage` do navegador e não são enviadas a um servidor do ORDO. Os dados não são sincronizados entre navegadores ou dispositivos; exporte um JSON para manter um backup ou transferir uma ficha.

A URL do webhook do Discord é mantida apenas durante a sessão da página e não é incluída no JSON exportado. Quando configurado, o webhook recebe os resultados das rolagens. Use uma URL privada e não a compartilhe.

## Estrutura do projeto

- `index.html`: interface da ficha.
- `css/style.css`: estilos e comportamento responsivo.
- `js/data.js`: catálogos de atributos, perícias, classes e graus de treinamento.
- `js/state.js`: múltiplas fichas, persistência local com migração e importação/exportação JSON.
- `js/rules.js`: cálculos de perícias, recursos máximos, defesa, bloqueio, esquiva, deslocamento, carga e limite de PE por turno.
- `js/dice.js`: rolagens de testes e seleção do dado.
- `js/discord.js`: validação do webhook e envio de resultados ao Discord.
- `js/ui-player.js`: renderização da interface e interação com o jogador.

## Versionamento

O projeto usa versionamento semântico (`MAJOR.MINOR.PATCH`):

- **MAJOR**: mudança incompatível no formato da ficha ou no comportamento existente.
- **MINOR**: funcionalidade nova compatível com as fichas existentes.
- **PATCH**: correção de erro ou melhoria compatível.

Ao entregar uma alteração, atualize a versão atual neste README conforme o impacto da mudança.
