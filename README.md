# ORDO — Ficha digital de agente

**Versão atual: 1.17.0**

Ficha web estática para organizar personagens de **Ordem Paranormal RPG**. O projeto usa HTML, CSS e JavaScript nativo, sem etapa de build ou servidor de aplicação.

> Projeto independente feito por fãs; não é afiliado nem endossado pelos criadores de Ordem Paranormal RPG.

## Recursos

- Cadastro do agente em modal, com NEX ajustável diretamente no card de atributos.
- Múltiplas fichas locais com alternância, criação, duplicação, exclusão protegida e migração automática do formato anterior.
- Registro do nome do jogador, origem do agente e nome da campanha.
- Cabeçalho compacto com resumo da ficha ativa e edição dos dados do agente em modal.
- Identificação do agente, classe, NEX, trilha, origem, jogador e campanha reunidos no cartão de perfil.
- Atributos editáveis com bloqueio e rolagem direta ao clicar quando bloqueados.
- Acompanhamento de PV, PE e SAN, com resumo de defesa, bloqueio, esquiva e outros valores derivados.
- Cálculo automático dos máximos de PV, PE e SAN por classe, NEX e atributos, com bônus extras configuráveis.
- Edição direta dos valores atuais de PV, PE e SAN, com botão individual para restaurar cada recurso ao máximo.
- Edição manual dos máximos de PV, PE e SAN.
- Nome do agente exibido no painel de atributos.
- Perícias em tabela compacta, com busca, treinamento destacado por bônus numérico, bônus adicionais e rolagens pelo nome ou pelo botão.
- Abas de combate, habilidades, rituais e inventário em um painel de ação.
- Formulários de criação nessas abas recolhidos até o jogador solicitar sua abertura.
- Criação e edição de ataques com fórmula de dano, margem e multiplicador crítico, bônus, tipo, alcance, perícia, atributo de dano e danos extras.
- Rolagens de ataque com atributo, treinamento e outros bônus da perícia; críticos multiplicam somente os dados de dano base, e os danos extras são rolados separadamente.
- Resumo dos ataques com perícia, dano, crítico, tipo e alcance; resultados críticos e dano total aparecem na notificação, no Discord e no Painel do Mestre.
- Cards de ataques, habilidades e rituais iniciam minimizados e podem ser expandidos individualmente; o inventário exibe os itens em linhas compactas.
- Ataques antigos são migrados automaticamente para os novos campos sem perder os dados já salvos.
- Cadastro de habilidades com título e descrição.
- Criação e edição de rituais com elemento, círculo, execução, alcance, área, alvo, duração, efeito, resistência e fórmulas para as versões base, discente e verdadeira.
- Cards de ritual iniciam minimizados com nome e uma grade compacta para as versões Normal, Discente e Verdadeiro; o botão `+`/`−` revela os detalhes, e cada fórmula pode ser rolada diretamente para enviar o resultado à notificação, ao Discord e ao Painel do Mestre.
- Menus de execução, alcance e duração com opções selecionáveis, preservando valores personalizados já salvos em fichas antigas.
- Salvamento automático no armazenamento local do navegador.
- Importação e exportação da ficha em JSON.
- Foto do personagem redimensionada e comprimida antes de ser salva.
- Envio opcional das rolagens para um webhook do Discord.
- Sincronização P2P opcional em tempo real com o Painel do Mestre, usando PeerJS/WebRTC.
- Histórico local das últimas 30 rolagens da ficha ativa, incluindo perícias, atributos, ataques e rituais, com limpeza independente.
- Painel do Mestre com cards de agentes, condições, recursos, defesas, inspeção de ficha e histórico local das últimas 30 rolagens recebidas, com limpeza independente da ficha do jogador.
- Interface responsiva com cabeçalho compacto, menu de fichas alinhado à tela e perícias em linhas compactas no mobile; capa de ficha e grade de três colunas em telas amplas.
- Tema escuro com tipografia Inter, Space Grotesk e JetBrains Mono e recursos gráficos locais.

## Acessar no GitHub Pages

- [Ficha do jogador](https://saynoise.github.io/ORDO/)
- [Painel do Mestre](https://saynoise.github.io/ORDO/mestre.html)

## Como executar

Como o projeto usa módulos JavaScript, abra-o por um servidor HTTP local, não diretamente por `file://`.

1. Na pasta do projeto, inicie o servidor:

   ```powershell
   py -m http.server 8000
   ```

2. Acesse <http://localhost:8000> no navegador.

O projeto também pode ser publicado no GitHub Pages configurando a branch `main` e a pasta raiz como origem de publicação.

## Sincronização com o Mestre

1. Abra `mestre.html` em uma segunda aba ou dispositivo e clique em **Abrir Sala**.
2. Compartilhe o código exibido com os jogadores.
3. Na ficha do jogador, clique em **Conectar ao Mestre** e informe esse código.

A ficha ativa é enviada ao conectar e após alterações; as rolagens são enviadas somente enquanto houver conexão. O Painel do Mestre mantém as últimas 30 rolagens recebidas no armazenamento local do navegador, inclusive ao fechar a sala ou recarregar a página. A ficha continua sendo salva localmente e funciona offline. A conexão usa o serviço de sinalização do PeerJS para estabelecer um canal WebRTC direto; qualquer pessoa com o código da sala pode tentar entrar, então compartilhe-o apenas com a mesa.

## Dados e privacidade

As fichas e as últimas 30 rolagens por ficha são salvas no `localStorage` do navegador. O Painel do Mestre também salva localmente as últimas 30 rolagens recebidas. Os botões de limpeza atuam somente sobre o histórico local da respectiva interface e não apagam o registro da outra. Sem conexão com uma sala, os dados não são enviados pela sincronização; quando conectada, a ficha ativa e as rolagens são transmitidas ao Mestre por WebRTC. O serviço PeerJS é usado para sinalização da conexão. Exporte um JSON para manter um backup ou transferir uma ficha.

A URL do webhook do Discord é mantida apenas durante a sessão da página e não é incluída no JSON exportado. Quando configurado, o webhook recebe os resultados das rolagens. Use uma URL privada e não a compartilhe.

## Estrutura do projeto

- `index.html`: interface da ficha.
- `css/style.css`: tema, estilos e comportamento responsivo das interfaces.
- `js/data.js`: catálogos de atributos, perícias, classes e graus de treinamento.
- `js/state.js`: múltiplas fichas, persistência local com migração e importação/exportação JSON.
- `js/rules.js`: cálculos de perícias, recursos máximos, defesa, bloqueio, esquiva, deslocamento, carga e limite de PE por turno.
- `js/dice.js`: rolagens de testes, interpretação de fórmulas de dano e aplicação de multiplicadores críticos.
- `js/discord.js`: validação do webhook e envio de resultados ao Discord.
- `js/sync.js`: conexão PeerJS/WebRTC entre jogador e Mestre.
- `js/roll-history.js`: persistência local dos históricos de rolagens do jogador e do Mestre.
- `js/ui-player.js`: renderização da interface e interação com o jogador.
- `js/ui-gm.js`: painel, cards de agentes e log de rolagens do Mestre.
- `mestre.html`: interface do Painel do Mestre.
- `assets/figma/`: ícones e recursos gráficos usados pelas interfaces.

## Versionamento

O projeto usa versionamento semântico (`MAJOR.MINOR.PATCH`):

- **MAJOR**: mudança incompatível no formato da ficha ou no comportamento existente.
- **MINOR**: funcionalidade nova compatível com as fichas existentes.
- **PATCH**: correção de erro ou melhoria compatível.

Ao entregar uma alteração, atualize a versão atual neste README conforme o impacto da mudança.
