# Foundry 3D View: guia rápido

Este módulo mostra a cena atual do Foundry VTT em 3D, no estilo dos RPGs táticos: o mapa vira o
chão, as paredes ganham altura, as portas abrem e fecham, e os tokens ficam de pé sobre o mapa.
A cena 2D continua como está: a visão 3D é uma camada por cima, que você abre e fecha quando quiser.

Este é um guia curto, em português. A descrição completa de cada recurso está no
[README](README.md) (em inglês).

- **Foundry:** testado no v14. O código de compatibilidade com o v13 continua no módulo, mas o v13 não é mais testado.
- **Cenas:** grade quadrada ou sem grade. Grade hexagonal ainda não funciona.
- **Sistema de jogo:** qualquer um. O módulo não depende do sistema.

## Instalar

1. Na tela de configuração do Foundry, abra **Add-on Modules → Install Module**.
2. Cole este endereço em **Manifest URL** e clique em **Install**:

   ```
   https://github.com/ULTRINH4/foundry-3d-view/releases/latest/download/module.json
   ```

3. Entre no seu mundo e ative **Foundry 3D View** em **Manage Modules**.

O Foundry passa a avisar quando sair uma versão nova (botão **Update**).

## Primeiros passos

1. **Abra a visão 3D:** nos controles de token (barra da esquerda), clique no botão do **cubo**. Ou aperte **Shift+V**.
2. **Ainda não tem um mapa com paredes?** No cartão de boas-vindas, clique em **Criar cena de demonstração**. O módulo monta uma pequena masmorra com paredes, portas, janelas, luzes, alturas, tokens e objetos 3D. Só o Mestre vê essa cena até ativá-la. O mesmo botão fica em **Configurar Visão 3D › Ajuda**.
3. **Olhe em volta:** arraste para mover a câmera, use a roda do mouse para o zoom e **Q** / **E** para girar.
4. **Mova um token:** clique no seu token para selecionar. Clique nele de novo (ou aperte **M**) para ver até onde ele vai: os quadrados azuis. Clique em um quadrado azul e o token anda até lá. Também dá para arrastar o token.
5. **Abra uma porta:** clique nela.
6. **As paredes atrapalham?** A tecla **C** alterna entre paredes erguidas, cortadas e baixas.
7. **Chame a atenção para um ponto:** segure o clique parado no chão por meio segundo. É o mesmo sinal (ping) do Foundry: todos na cena veem.

A barra de botões fica embaixo, logo acima da barra de macros do Foundry, e acompanha o tema claro ou escuro da interface. O botão grande, **Mover**, só acende quando um token seu está selecionado. Os botões com atalho mostram a tecla no canto (M, Q, E, C); passe o mouse sobre um botão para ver o nome dele.
O botão **?** lista todos os atalhos, e a engrenagem abre as configurações. Se a tela for estreita, parte dos botões vai para a lista do botão **…**.

## Para o Mestre

- **Levar os jogadores para a visão 3D.** Há duas formas:
  - o botão **Abrir para os jogadores**, na barra da visão 3D, abre a visão na hora para os jogadores que estão na cena;
  - a opção **Abrir em 3D para os jogadores**, na configuração da cena (seção **Visão 3D**), abre a visão para cada jogador que chega àquela cena.

  O jogador pode fechar a visão quando quiser. Quem preferir decidir sempre sozinho desliga **Deixar o Mestre abrir a visão 3D para mim** em **Configurar Visão 3D › Câmera**.
- **Alturas do terreno.** Abra as **Ferramentas do mestre** (chave inglesa): a faixa **Construir** aparece acima da barra. Escolha **Alturas**: o clique eleva um quadrado; o botão direito, ou Shift+clique, rebaixa. **Desfazer** é Ctrl+Z. **Exportar** e **Importar** guardam e trazem as alturas em um arquivo: veja [Alturas em um arquivo](#alturas-em-um-arquivo-json).
- **Aparência da cena.** Na configuração da cena, a seção **Visão 3D** tem os temas de ambientação (Masmorra, Taverna, Castelo, Caverna, Vila, Mansão, Nave sci-fi). Um clique define paredes, portas, janelas, céu e poeira.
- **Texturas e alturas por parede.** A ficha de configuração de cada parede tem os campos **Textura 3D** e **Altura 3D** (0,5 é uma meia parede). Para mudar várias de uma vez, selecione as paredes e use o botão do rolo de pintura nos controles de parede.
- **Objetos 3D.** Na faixa **Construir**, o botão **Objetos** abre 33 objetos prontos (árvores, móveis, barris, fogueira…). Escolha um e clique nos quadrados. Com um objeto selecionado: **R** gira, **+ / −** muda o tamanho, **Delete** apaga.
- **Personagens 3D.** Veja [Usar um personagem 3D](#usar-um-personagem-3d-tripo-meshy-blender). Para os jogadores que não podem navegar nos arquivos do servidor, ponha os modelos na lista **Modelos do mundo** (o botão está na própria janela **Modelo 3D**).
- **Imagem do token ou retrato.** Veja [Escolher a arte do token no 3D](#escolher-a-arte-do-token-no-3d).
- **Níveis (v14).** A visão 3D acompanha o nível que você está vendo no Foundry.

## Escolher a arte do token no 3D

Cada token pode mostrar no 3D a **imagem do token** ou o **retrato do personagem**. No mapa 2D nada muda.

- **Em um token:** clique com o botão direito nele, depois no botão **Modelo 3D** (o bonequinho), escolha uma das duas miniaturas e clique em **Aplicar**. Dá para trocar quando quiser. O mestre e o dono do token podem fazer isso.
- **Em todos os tokens:** em **Configurar Visão 3D → Tokens**, mude **Imagem dos tokens no 3D**. Um token que já tem a própria escolha continua com ela.
- **Nos tokens novos de um personagem:** use o campo **Imagem no 3D** na ficha do **token protótipo**.

Se você trocar o retrato na ficha do personagem, o 3D acompanha na hora. Personagem sem retrato usa a imagem do token.

## Alturas em um arquivo (.json)

Na faixa **Construir**, **Exportar** baixa as alturas pintadas na cena, e **Importar** aplica na cena as alturas de um arquivo. Serve para guardar uma cópia, levar as alturas para outra cena ou outro mundo, ou fazê-las em um editor de texto ou em outro programa.

O arquivo é um desenho do mapa: cada linha é uma fileira de quadrados, de cima para baixo.

```json
{
  "type": "foundry-3d-view/heights",
  "version": 1,
  "scene": "Fortaleza",
  "cols": 4,
  "rows": 3,
  "distance": 1.5,
  "units": "m",
  "heights": [
    [1.5, 1.5, 1.5, 1.5],
    [1.5,   0,   0, 1.5],
    [1.5, 1.5,   3,   3]
  ]
}
```

- **Para criar um arquivo à mão, basta o `heights`.** Quadrado sem altura é `0` ou `null`, e nada fica abaixo de 0. Use ponto nos decimais (`1.5`). Exportar uma cena ainda plana dá um arquivo do tamanho certo, pronto para preencher.
- **Unidade de medida:** as alturas estão em `units`, e `distance` diz quanto mede um quadrado. Se a cena usar outra unidade, a conversão é por quadrados: 10 ft em uma grade de 5 ft viram 3 m em uma grade de 1,5 m.
- **Arquivo de outro tamanho:** o módulo pergunta se quer **Esticar** (o mapa do arquivo cobre a cena inteira) ou **Manter o tamanho** (quadrado por quadrado, a partir do canto superior esquerdo).
- **Nada se perde sem querer:** ele pergunta antes de substituir alturas já pintadas, e o botão **Desfazer** traz as anteriores de volta.
- **Também aceita** uma cena exportada pelo próprio Foundry (*Exportar dados*), se ela tiver alturas pintadas.
- Se o arquivo tiver um erro, nada muda e o aviso diz qual é e em que linha está.

## Usar um personagem 3D (Tripo, Meshy, Blender…)

Um token pode aparecer no 3D como um modelo, no lugar da imagem. No mapa 2D nada muda.

1. **Gere e baixe o personagem.** No site do Tripo, exporte em **GLB**. Serve qualquer arquivo `.glb`, de qualquer programa. Se o site oferecer animações, inclua uma de parado e uma de andar.
2. **Abra a janela.** Clique com o botão direito no token e depois no botão **Modelo 3D** (o bonequinho). Para valer em todos os tokens novos do personagem, use o mesmo campo na ficha do **token protótipo** do ator.
3. **Escolha o arquivo.** O botão **Escolher arquivo…** abre os arquivos do Foundry, onde você também envia o `.glb`.
4. **Ajuste.** A prévia mostra o personagem; arraste para olhar em volta. A **seta no chão é a frente**: se ele estiver de lado, corrija em **Giro**. Há também **Tamanho** e **Altura sobre a base**.
5. Clique em **Aplicar**.

O personagem vira para onde anda e fica olhando para lá. Se você girar o token no Foundry, ele acompanha. As animações de parado e de andar são achadas pelo nome; se não forem as certas, escolha outras na janela. Modelo sem animação desliza com um leve balanço, como uma miniatura.

**Arquivos pesados** deixam o jogo lento: 20 mil faces e texturas de 1024 ou 2048 pixels bastam para um token. A janela avisa quando o arquivo passa do razoável. Arquivos comprimidos (Draco, meshopt ou KTX2) não são aceitos.

## Atalhos

Os atalhos valem com o mouse sobre a visão 3D.

| Tecla ou gesto | O que faz |
|---|---|
| **Shift+V** | Abre ou fecha a visão 3D |
| **Arrastar** | Move a câmera (fora do seu token) |
| **Roda do mouse** | Zoom |
| **Q / E** | Gira a câmera |
| **C** | Paredes: erguidas / cortadas / baixas |
| **Clique no token** | Seleciona. Clique de novo para entrar no modo de movimento |
| **M** | Modo de movimento do token selecionado |
| **W A S D / setas** | Anda com o token um quadrado (ou move o cursor no modo de movimento), conforme a tela |
| **Enter** | Anda até o cursor |
| **Esc** | Sai do modo de movimento |
| **Arrastar um token** | Régua de arrasto: mostra os quadrados, o caminho e a distância; solte para andar até lá |
| **Clique em uma porta** | Abre ou fecha |
| **Segurar o clique no chão** | Sinaliza aquele ponto para todos. Mestre com Shift: leva a visão de todos até lá |
| **T** | Marca como alvo o token sob o ponteiro (Shift mantém os outros) |
| **Botão direito no seu token** | Abre o Token HUD do Foundry (e a escolha da **Base 3D** e do **Modelo 3D**) |
| **Botão direito fora de um token** | Solta a seleção |
| **R · + / − · Delete** | Mestre, com um objeto 3D selecionado: girar, redimensionar, apagar |

## Configurações

Tudo fica em uma janela só, **Configurar Visão 3D**: pela engrenagem na barra da visão 3D ou em
**Configure Settings**. As abas são Câmera, Paredes e portas, Tokens, Ambiente, Movimento,
Desempenho e Ajuda. Os jogadores veem só as opções que valem para eles.

## Perguntas comuns

**Não encontro o botão do cubo.**
Ele fica nos controles de token, o primeiro grupo da barra da esquerda. O atalho **Shift+V** faz o mesmo. Se a cena tiver grade hexagonal, a visão 3D não abre: por enquanto ela só funciona com grade quadrada ou sem grade.

**A visão 3D está lenta.**
Em **Configurar Visão 3D › Desempenho**, troque a qualidade para **Média** ou **Baixa**. Na aba **Ambiente** você também pode desligar sombras, clima e poeira. Quando a taxa de quadros fica baixa por um tempo, o próprio módulo sugere uma qualidade mais leve.

**Escolhi um modelo 3D, mas continua aparecendo a imagem.**
A imagem aparece enquanto o arquivo carrega, quando ele não pôde ser usado (a janela **Modelo 3D** diz o motivo) e na qualidade **Baixa**.

**A tela 3D ficou vazia, com um aviso sobre o contexto gráfico.**
O navegador pausou o desenho 3D. Isso acontece, por exemplo, quando o driver de vídeo reinicia ou o notebook volta da suspensão. Normalmente a visão volta sozinha em instantes. Se não voltar, clique em **Reabrir a visão 3D**.

**Os jogadores veem o mesmo que eu?**
Não. Cada jogador vê o que o token dele vê, com névoa de guerra, como no 2D. O Mestre vê tudo, a não ser que selecione um token com visão.

**O módulo muda a minha cena?**
A cena 2D não muda. O módulo guarda só o que é dele: as alturas dos quadrados, o tema e as texturas da cena, a textura e a altura de cada parede, a base e o modelo 3D de cada token. Os objetos 3D são tiles comuns do Foundry.

**Funciona com o meu sistema de jogo?**
Sim. O módulo usa só o que é do próprio Foundry (cena, paredes, tokens, luzes). Os testes automáticos rodam com o sistema Call of Cthulhu 7ª edição no Foundry v14.

**Meu mapa não tem paredes. Funciona?**
Funciona: o mapa vira o chão e os tokens ficam de pé sobre ele. Você pode pintar alturas e colocar objetos 3D. As paredes do Foundry é que criam as paredes em 3D.

**Como relato um problema?**
Abra **Configurar Visão 3D › Ajuda** e clique em **Copiar diagnóstico**. Ele copia as versões do Foundry, do sistema e do módulo, o navegador, a placa de vídeo, a taxa de quadros, as opções do módulo e os módulos ativos. Não copia nomes (mundo, cenas, usuários, tokens) nem caminhos de arquivos. Depois abra um relato em <https://github.com/ULTRINH4/foundry-3d-view/issues>, cole o diagnóstico e conte o que aconteceu. Pode escrever em português.
