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

## Atualização
O app procura versão nova sozinho e instala quando você fecha.

## Para quem mantém o código
- `npm install` e `npm start` para rodar.
- Para lançar versão nova: mude `version` no `package.json`, faça commit e crie uma tag `vX.Y.Z`. O GitHub Actions monta o `.exe` e publica no Releases.
