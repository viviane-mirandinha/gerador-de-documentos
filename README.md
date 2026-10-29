# Gerador de PDF

App web **local** e de uso pessoal: você envia um modelo `.docx` com campos `{{assim}}`,
preenche um formulário e baixa o PDF. Roda só nesta máquina (`127.0.0.1`).

- Protegido por senha (só o hash fica em `config/.idx-7c41e9.dat`; troque com `pnpm senha`). Tudo, páginas e APIs, exige login.
- Envio opcional para o Telegram: usa a SUA conta (API de usuário, GramJS). Entre uma vez com `pnpm telegram` (a sessão fica em `config/.tg-3b8d51.dat` e equivale à conta logada: proteja com BitLocker e não compartilhe). Depois, em Configurações, crie um botão por destino (nome, cor e chat; ex.: "Telegram - João"), salvos em `config/destinos-telegram.json`. Só nesses botões o PDF sai da máquina.
- Nada é salvo: sem banco, sem histórico. (Exceção: os valores predefinidos que você cadastra
  em Configurações, num arquivo JSON local.)
- Modelo e PDF vivem só em uma pasta temporária (criada por geração e apagada ao final, mesmo em erro).
- Sem chamadas externas: sem analytics, sem CDN, sem fontes do Google. Telemetria do Next desligada.
- Os valores dos campos nunca vão para o log.

## Requisitos

| Programa | Versão | Para quê |
|---|---|---|
| Node.js | 20 ou mais novo | rodar o app |
| pnpm | 9 ou mais novo | instalar dependências |
| Microsoft Word **ou** LibreOffice | qualquer recente | converter `.docx` em PDF |

### Qual conversor é usado

O app escolhe sozinho, nesta ordem:

1. **Microsoft Word** instalado (Windows e macOS): resultado idêntico ao do Word.
2. **LibreOffice**, se não achar o Word.
3. Se não achar nenhum dos dois, mostra um aviso pedindo para instalar um deles.

Se o Word for encontrado mas falhar ou travar (60 s), o app tenta o LibreOffice antes de desistir.
`CONVERTER=libreoffice` ou `CONVERTER=word` força um só.

No Windows o Word é controlado por PowerShell (automação COM, em segundo plano, sem janela); no macOS,
por AppleScript (na primeira vez o macOS pede permissão de automação). Se você já tiver o Word aberto
com documentos, eles não são fechados. Linux não tem Word nativo, então usa o LibreOffice.

### Instalar

**Windows**
- Node.js: <https://nodejs.org> (versão LTS) ou `winget install OpenJS.NodeJS.LTS`
- pnpm: `npm install -g pnpm`
- LibreOffice: <https://www.libreoffice.org/download> ou `winget install TheDocumentFoundation.LibreOffice`

**macOS** (com [Homebrew](https://brew.sh))
```sh
brew install node pnpm
brew install --cask libreoffice
```

**Linux**
```sh
# Debian/Ubuntu
sudo apt install nodejs npm libreoffice-writer && sudo npm install -g pnpm
# Fedora
sudo dnf install nodejs libreoffice-writer && sudo npm install -g pnpm
# Flatpak (qualquer distro) — o app detecta sozinho
flatpak install flathub org.libreoffice.LibreOffice
```

O app procura o LibreOffice nesta ordem: variável `SOFFICE_PATH` → `soffice` no `PATH` → caminhos
padrão do Windows/macOS/Linux → Flatpak. Se estiver em outro lugar, defina:

```sh
SOFFICE_PATH=/caminho/para/soffice pnpm dev
```

> **Flatpak:** o LibreOffice instalado por Flatpak não enxerga `/tmp`, então nesse caso o app usa
> `~/.cache/gerador-pdf` como pasta temporária (também criada e apagada a cada geração).

## Usar

```sh
pnpm install
pnpm dev          # desenvolvimento: http://127.0.0.1:3000
pnpm start:local  # build + servidor + abre o navegador em http://127.0.0.1:3000
```

Outros comandos: `pnpm check` (lint + tipos + testes), `pnpm test`, `pnpm build`.

A primeira conversão leva alguns segundos a mais (o LibreOffice cria um perfil novo a cada geração,
para não conflitar com um LibreOffice aberto).

## No dia a dia

- **Prévia:** ao chegar na revisão, o PDF é gerado sozinho e aparece à direita (em telas largas) ou abaixo, antes de você gerar (não conta no histórico). "Atualizar" gera de novo.
- **Últimos clientes:** depois de gerar, copiar ou enviar, o cliente entra na lista "Últimos clientes" da lateral
  (20 no máximo, o mais recente no topo). Na etapa de preenchimento, clicar num deles puxa nome, CPF/CNPJ e
  endereço para o modelo aberto; o "x" esquece o cliente. O mesmo cliente (mesmo CPF/CNPJ ou nome) não se repete e
  reúne os dados de modelos diferentes. Datas, valores e textos do documento não são puxados. A lista fica no
  navegador desta máquina, em texto.
- **Favoritos e recentes:** a estrela ao lado de cada modelo o fixa no topo; os últimos usados vêm logo depois.
- **Rascunho:** o que você digita é guardado no navegador e volta se a página fechar. Some ao gerar o documento
  ou depois de 7 dias. Fica em texto no armazenamento do navegador desta máquina (limpe os dados do site para apagar).
- **Histórico:** página `/historico`, em `config/historico.json`. Só data, modelo, cliente e como saiu (baixado,
  copiado ou botão do Telegram). Guarda os últimos 500.
- **Saúde:** página `/saude` confere o conversor de PDF, as pastas, a senha e o Telegram, com testes reais
  ("Testar conversão", "Verificar Telegram") e, se algo falhar, o motivo e como resolver.
- **Início automático (Windows):** `pnpm inicio:instalar` faz o programa subir sozinho e escondido ao entrar no
  Windows (abra http://127.0.0.1:3000). Ele reaproveita o último build; depois de atualizar o código, rode
  `pnpm start:local` uma vez para refazer. `pnpm inicio:remover` desliga; `pnpm inicio:status` mostra se está ligado.
  A saída do servidor fica em `config/servidor.log`.

## Pasta de modelos

Coloque seus `.docx` na pasta **`modelos/`** (na raiz do programa). Ao abrir o site, todos os arquivos
dela aparecem no menu lateral **Modelos da pasta**; um clique abre o modelo direto no formulário.
Adicionou ou removeu arquivo com o site aberto? Clique em **Atualizar** (ou recarregue a página).

- Só `.docx` na própria pasta (subpastas, arquivos ocultos e os `~$...` temporários do Word são ignorados).
- O conteúdo da pasta nunca entra no git. Para usar outra pasta: `TEMPLATES_DIR=/caminho pnpm dev`.
- O app só **lê** os modelos dessa pasta; os PDFs continuam sendo gerados em pasta temporária.

## Como escrever o modelo no Word

Escreva os campos entre chaves duplas, direto no texto: `{{nome_completo}}`. Não importa se o Word
dividir a tag internamente por causa de formatação. Use letras, números e `_` (sem espaços).

- Campo repetido (`{{nome}}` em vários lugares) é preenchido **uma vez só**.
- Os campos aparecem no formulário **na ordem em que surgem** no documento (corpo primeiro, depois
  cabeçalhos e rodapés).
- Listas e condicionais (`{{#itens}}…{{/itens}}`) **não** são suportadas e geram um aviso.

O tipo do campo é deduzido pelo começo do nome:

| Nome do campo | Tipo | Como sai no PDF |
|---|---|---|
| `data_nascimento`, `data` | texto com 3 botões: **Data** (`13/10/2026`), **Data e hora** (`13/10/2026 18:45`) e **Por extenso** (`13 de Outubro de 2026`), sempre no horário de Brasília | como digitado/inserido |
| `valor_total`, `valor` | moeda | `R$ 1.234,56` |
| `cpf_cliente`, `cpf` | CPF | `000.000.000-00` |
| `cnpj_empresa`, `cnpj` | CNPJ | `00.000.000/0000-00` |
| `texto_clausula`, ou qualquer nome com `endereco` / `observacao` | texto longo (quebras de linha mantidas) | como digitado |
| qualquer outro (`nome_completo`, `cidade`…) | texto | como digitado |

**Datas que já vêm preenchidas** (horário de Brasília): o app entende o que o nome quer dizer, mesmo
escrito um pouco diferente ou com erro de digitação, e preenche o valor óbvio ao abrir o modelo:

| Nome (exemplos) | Vem preenchido com |
|---|---|
| `data`, `data_hoje`, `data_atual`, `data_emissao`, `data_assinatura` | `13/10/2026` |
| `data_por_extenso`, `dataExtenso`, `data_por_extencso` | `13 de Outubro de 2026` |
| `data_e_hora`, `dataHora`, `data_horario` | `13/10/2026 18:45` |
| `hora`, `horario` | `18:45` |

Datas que não são "hoje" (`data_nascimento`, `data_pagamento`, `data_vencimento`…) continuam
vazias. Você pode editar qualquer valor preenchido antes de gerar.

O rótulo do formulário vem do nome: `nome_completo` → "Nome completo".

**Valores predefinidos** (botões de preenchimento rápido): em **Configurações** (botão no topo da
página) você cadastra, para um código de campo, os valores que viram botões ao lado dele. Já vem com
`nome_agente` → "Patrícia Costa Ferreira" e "Gabriel Carneiro de Oliveira". Um clique preenche; o campo
continua aceitando qualquer outro valor. O código não diferencia maiúsculas nem acentos (`Nome_Agente`
= `nome_agente`). Ficam salvos em `config/predefinidos.json` (ou `PRESETS_FILE=/caminho`); enquanto
esse arquivo não existe, valem os padrões.

Campo deixado vazio sai em branco (o app pede confirmação antes). O PDF sai como
`<nome-do-modelo>-<nome-do-cliente>-<cpf>.pdf`, ex.: `cliente-do-mes-marcos-souza-costa-12312312312.pdf`.
O app identifica sozinho o campo do nome do cliente (`nome_cliente`, `nome_completo`, `contratante`,
`nome`…, ignorando `nome_empresa`, `nome_do_pai` etc.) e o CPF (preferindo o do cliente). Parte sem
campo ou vazia é omitida. O nome aparece na revisão antes de gerar, junto de dois seletores
("Campo do nome do cliente" e "Campo do CPF") para corrigir a escolha automática, se precisar.

Um modelo de exemplo está em `test/fixtures/modelo-exemplo.docx` (gerado por `node scripts/make-sample.mjs`).

> **Fontes:** o PDF é gerado pelo LibreOffice desta máquina. Para ficar igual ao Word, as fontes usadas
> no modelo precisam estar instaladas aqui; sem elas o LibreOffice troca por outra parecida e a
> quebra de linhas/páginas pode mudar.

## Copiar o PDF para a área de transferência

Na revisão, **Copiar PDF** gera o PDF e o coloca na área de transferência como **arquivo**; é só
colar (Ctrl+V / ⌘V) em e-mail, WhatsApp Web, Drive ou uma pasta. Uma animação mostra o andamento.

- **Windows:** `Set-Clipboard` (PowerShell, já vem no sistema). **macOS:** `osascript`.
- **Linux:** precisa de `wl-clipboard` (Wayland) ou `xclip` (X11): `sudo apt install wl-clipboard xclip`.
  Sem eles o app avisa e você usa o botão de baixar.
- A área de transferência guarda só o **caminho** do arquivo, então esse PDF fica numa pasta temporária
  (`gerador-pdf-clipboard`) até a próxima cópia ou até o servidor ser encerrado, quando é apagado.
  É a única exceção à regra "nada fica guardado"; para o app não deixar arquivo nenhum, use só Baixar.

## Privacidade e limites

- Servidor só em `127.0.0.1`: ninguém da rede acessa.
- Upload: no máximo 20 MB, só `.docx` (confere extensão e assinatura ZIP).
- Conversão: uma por vez (fila em memória), timeout de 60 s.
- `.gitignore` bloqueia `*.docx` e `*.pdf` (exceto em `test/fixtures`). Não há remoto git.

## Estrutura

```
src/app/api/fields    POST: lê o modelo e devolve os campos
src/app/api/generate  POST: preenche, converte e devolve o PDF
src/app/api/presets   GET/PUT: lê e grava os valores predefinidos
src/app/configuracoes página de Configurações (valores predefinidos)
src/lib/presets.ts    validação e busca dos valores predefinidos (presets-store.ts grava o JSON)
src/lib/template.ts   docxtemplater + pizzip (extração e substituição)
src/lib/converter.ts  escolhe Word → LibreOffice → aviso; fila de uma conversão por vez
src/lib/word.ts       detecta e converte com o Word (PowerShell/AppleScript)
src/lib/soffice.ts    localiza e converte com o LibreOffice (execFile, timeout)
src/lib/fields.ts     rótulo e tipo do campo
src/lib/format.ts     data, moeda, CPF, CNPJ
src/components/generator.tsx  a página de 3 etapas
test/                 Vitest (a conversão real é pulada se não houver LibreOffice)
```

## Velocidade da conversão (Windows com Word)

O programa mantém um Word invisível aberto e reaproveita-o (`src/lib/word-worker.ts`): o primeiro PDF paga a
abertura (cerca de 1,5 s; ela começa assim que você abre um modelo) e os seguintes saem em cerca de 0,2 s.
O Word fecha sozinho depois de 10 minutos sem uso. O mesmo documento (modelo + valores) pedido de novo
(prévia, depois baixar, copiar ou enviar) vem de um cache em memória e sai na hora.
Se o servidor for derrubado de repente, o próximo que subir fecha o Word que ficou sem dono.

## Documento automático pelo Telegram

Em **Configurações → Documento automático** você escolhe **um chat**. Enquanto o programa está aberto, ele
escuta esse chat: quando aparece a palavra `termo` ou `confidencialidade` (em qualquer parte da mensagem, ou em
outra mensagem até 1 minuto antes ou depois) junto com o nome e o CPF do cliente, ele gera o PDF do modelo
escolhido (padrão: `confidencialidade.docx`) e o envia **nesse mesmo chat**, com a mensagem
`modelo - cliente - agente`.

```
NAME: Nome do Cliente
CPF: 00000000000
Termo
```

- **Nome:** o do rótulo `NAME`. Se o `NOTE` tiver o mesmo primeiro nome e um nome mais completo, usa o do `NOTE`.
  Nome todo em maiúsculas vira "Nome Próprio" (com da/de/do em minúsculas). Sem rótulos, tenta achar uma linha só com o nome.
- **CPF:** precisa ter os dígitos verificadores corretos. Dois CPFs diferentes na janela = não gera.
- **Preenchido sozinho:** agente (padrão "Gabriel Carneiro de Oliveira", editável), data por extenso e data e hora
  (horário de Brasília, de agora). Qualquer outro campo do modelo fica vazio.
- **Outro agente:** se numa linha aparecer só o nome `Patrícia Costa Ferreira` (qualquer caixa, com ou sem acento;
  é o único nome reconhecido, outros são ignorados), o agente do documento vira esse nome. Se o nome chegar depois de
  o documento já ter sido enviado (até 1 minuto depois), o app gera outro documento do mesmo cliente com esse agente,
  **apaga o anterior do chat primeiro** e só então envia o novo (o chat fica sem documento, nunca com o errado
  junto). Se não conseguir apagar, avisa nas Mensagens salvas e envia o corrigido assim mesmo.
- **Mensagens coladas de log:** o começo `[29-Oct-26 10:07 AM] Line 2:` das linhas é ignorado.
- **Se algo faltar** (nome, CPF inválido...), nada é gerado e o motivo chega nas **Mensagens salvas**, com o prefixo
  `[Gerador]`. Mensagens com esse prefixo, ou que tragam arquivo, nunca disparam nada.
- **Segurança:** só o chat escolhido é lido; cada mensagem serve a um pedido só; no máximo 10 documentos em 10 minutos.
- **Só vale com o programa aberto** (use o início automático do Windows). Mensagens recebidas com ele fechado não são lidas.
- **Teste sem risco:** escolha "Mensagens salvas" como chat e escreva a mensagem para você mesmo.
- A escuta usa uma conexão permanente com o Telegram (a mesma dos botões de envio, para o login não ser derrubado).
  O estado aparece em Configurações e na página Saúde. A leitura é por regras fixas, no seu computador: nenhuma
  mensagem é enviada a serviços de IA.
