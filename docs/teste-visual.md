# Teste visual (regressão por captura de tela)

Script: `tests/visual/teste_visual.cjs`. Escrito do zero para este repositório. A ideia do ciclo
"estudar, construir, conferir" veio do projeto Craft Anything; nenhum código dele foi usado.

## O que ele faz

1. Sobe o app local (`python3 -m http.server`, porta 8825) no nicho **Bamba** com 7 pontos de venda **fictícios**
   e relógio fixo em 15/12/2026 12:00 (horário de Brasília). Assim a tela é a mesma em qualquer dia.
2. Abre 5 telas: **Início, Carteira, Pipeline, Relatórios e Rota** em 3 larguras: **390 px** (celular),
   **820 px** (tablet) e **1440 px** (computador). São 15 capturas da página inteira, no tema claro.
3. Compara cada captura com a baseline versionada em `tests/visual/baseline/` pixel a pixel e dá uma
   **nota de 0 a 100** (100 = idêntica). Pixel com diferença pequena (até 24 de 255 por canal) conta como igual,
   para não reprovar por serrilhado de fonte. Se a altura ou a largura mudarem, a área a mais conta como diferente.
4. Confere o layout em cada largura:
   - **rolagem horizontal** da página (conteúdo mais largo que a tela);
   - **elemento fora da tela** (sai pela direita ou pela esquerda sem estar dentro de uma área com rolagem própria,
     como o Kanban ou as tabelas, que rolam de propósito; menu/gaveta fixos escondidos fora da tela são ignorados);
   - **texto cortado** (caixa com `overflow: hidden` mais estreita que o texto e sem reticências "…");
   - erro de JavaScript na página.
5. Passa quando a nota é maior ou igual ao limite **e** não há problema de layout.

O teste não muda o app. Durante a captura ele só desliga animações, transições, cursor piscando e avisos (toasts),
e bloqueia fontes externas, CDN, Supabase e APIs, igual aos testes e2e.

## Como rodar

```bash
node tests/visual/teste_visual.cjs                      # compara com a baseline (limite 99,5)
node tests/visual/teste_visual.cjs --limite=98          # outro limite (ou VISUAL_LIMITE=98)
node tests/visual/teste_visual.cjs --telas=hoje,rota --larguras=390
node tests/visual/teste_visual.cjs --sem-layout         # só a comparação de pixels
node tests/visual/teste_visual.cjs --atualizar          # grava as capturas atuais como nova baseline
node tests/visual/teste_visual.cjs --simular-defeito    # prova que o teste reprova (não grava baseline)
```

Ids das telas: `hoje`, `contas`, `pipeline`, `relatorios`, `rota`.

Saída em `tests/visual/resultado/` (fora do Git): `relatorio.html` (baseline, atual e diferença lado a lado),
`relatorio.json`, `atual-*.png` e `diff-*.png` (vermelho = pixel diferente). Termina com código 1 se algo reprovar.

## Quando atualizar a baseline

Só quando a mudança de visual for **intencional** e aprovada. Fluxo:

1. Rode o teste e abra `tests/visual/resultado/relatorio.html`.
2. Confira que só mudou o que devia mudar.
3. Rode `--atualizar` e commite `tests/visual/baseline/` junto com a mudança, dizendo no PR o que mudou.

## Como ler a nota

- **100**: idêntica.
- **99,5 a 99,99**: diferença mínima (alguns pixels). Normalmente passa.
- **Abaixo de 99**: algo mudou de verdade. Se um bloco ganhou ou perdeu altura, tudo que vem abaixo dele
  desloca e a nota cai bastante, mesmo que a mudança seja pequena. Olhe a imagem de diferença: a faixa vermelha
  começa onde está a mudança (o terminal mostra a faixa `y=` afetada).

## Limitações

- A renderização depende do sistema (fontes, versão do Chromium). A baseline atual foi gerada no ambiente
  Linux de desenvolvimento, com o Playwright pré-instalado e sem as fontes do Google (bloqueadas no teste).
  Em outra máquina a primeira execução pode dar nota menor sem nenhum defeito: nesse caso gere a baseline
  nessa máquina com `--atualizar` antes de comparar.
- Ainda não roda no GitHub Actions. Para isso, gerar a baseline no próprio runner (por exemplo, como artefato)
  antes de usar como trava.
- Cobre só o tema claro, o nicho Bamba e o topo de cada tela (sem abrir modais, painéis ou abas internas).
