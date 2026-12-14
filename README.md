# CasalszLL Chat

Chat da live (Twitch + Kick) sobreposto ao jogo, para Windows.

## Como instalar
1. Abra a página **Releases** deste repositório (lado direito, "Releases").
2. Baixe o arquivo `CasalszLL-Chat-Setup-X.Y.Z.exe` da versão mais nova.
3. Dê dois cliques. Se aparecer "O Windows protegeu o computador", clique em **Mais informações** → **Executar assim mesmo**.
4. O app abre sozinho e cria um atalho na Área de Trabalho.

## Como usar
- **Ctrl+Alt+F9**: trava / destrava o chat.
  - **Travado**: o clique passa direto para o jogo, o chat só aparece.
  - **Destravado**: arraste pela barra roxa, mude o tamanho pelo cantinho de baixo, role, digite e clique no nome de alguém para dar timeout/ban.
- Ícone perto do relógio do Windows: travar/destravar, configurações, trazer o chat para o meio da tela, fechar.
- Funciona com o jogo em **tela cheia em janela / sem bordas (borderless)**. Em "tela cheia exclusiva" o Windows não deixa nenhuma janela ficar por cima.

## Comandos (digite no campo de mensagem, com o chat destravado)
Digite `/ajuda` para ver a lista no próprio app. O botão **T / K / T+K** do lado do campo escolhe para onde vão as mensagens e os comandos.
- `/ban nome [motivo]`, `/unban nome`, `/timeout nome [10m|1h|600] [motivo]`, `/untimeout nome` (Twitch e Kick)
- `/clear`, `/shoutout nome`, `/raid canal`, `/unraid`, `/vip nome`, `/unvip nome`, `/mod nome`, `/unmod nome`, `/announce texto`
- `/slow [s]`, `/slowoff`, `/emoteonly`, `/emoteonlyoff`, `/followers [min]`, `/followersoff`, `/subscribers`, `/subscribersoff` (só Twitch)
- Clicar no nome de alguém: timeout 1 min / 10 min / 1 hora, apagar mensagem, shoutout (Twitch), banir.

## Login da Kick (enviar e moderar na Kick)
Precisa de um app da Kick (kick.com → Configurações → Desenvolvedor) com:
- Redirecionar URL: `http://localhost:38475/callback`
- Escopos: ler informações do usuário, ler informações do canal, escrever no feed do chat, ações de moderação para moderadores, ações de moderação nas mensagens do chat.
O ID e o segredo do cliente ficam nos segredos do GitHub deste repositório (`KICK_CLIENT_ID` e `KICK_CLIENT_SECRET`, em Settings → Secrets and variables → Actions). Sem eles, o app só mostra o chat da Kick.

## Atualização
O app procura versão nova sozinho e instala quando você fecha.

## Para quem mantém o código
- `npm install` e `npm start` para rodar.
- Para lançar versão nova: mude `version` no `package.json` e faça commit na `main`. O GitHub Actions cria a tag, monta o `.exe` e publica no Releases.
