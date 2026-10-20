@AGENTS.md

# Gerador de PDF

App web local de uso pessoal (Next.js + docxtemplater + LibreOffice/Word). Detalhes de uso e
estrutura estão no `README.md`.

## Nova versão = novo .zip

Toda vez que eu terminar uma nova versão (um conjunto de mudanças concluído, depois de `pnpm check`
passar e do commit), gerar automaticamente o arquivo `Archive.zip` na raiz do projeto, **sem** `.git`,
`.next`, `node_modules` e `.gitignore`. Não precisa pedir; faça no fim do trabalho e avise.

```sh
cd /home/deck/Documents/gerador-pdf
rm -f Archive.zip
zip -r Archive.zip . -x ".git/*" ".next/*" "node_modules/*" ".gitignore" "Archive.zip"
```

- O `Archive.zip` não entra dentro dele mesmo (por isso o último `-x`).
- Conferir com `unzip -l Archive.zip | grep -E "\.git|\.next|node_modules"` (não pode listar nada).
