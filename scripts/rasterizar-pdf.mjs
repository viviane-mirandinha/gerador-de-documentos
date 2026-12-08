// Mostra como ficaria um PDF "rasterizado": cada página vira imagem, então o texto deixa de ser selecionável
// e editável. Serve só para comparar o resultado (tamanho e legibilidade) antes de mudar o gerador.
// Uso: pnpm rasterizar "<arquivo.pdf>" [dpi]     (dpi padrão: 300)
// Precisa do Ghostscript (grátis): https://ghostscript.com/releases/gsdnld.html
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { readdir, readFile, rm, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

/** Procura o Ghostscript: GS_PATH, depois o PATH, depois a pasta padrão do Windows. */
async function findGhostscript() {
  const fromEnv = process.env.GS_PATH?.trim()
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null

  const names = process.platform === "win32" ? ["gswin64c", "gswin32c", "gs"] : ["gs"]
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue
    for (const name of names) {
      for (const ext of process.platform === "win32" ? [".exe", ""] : [""]) {
        const candidate = path.join(dir, name + ext)
        if (existsSync(candidate)) return candidate
      }
    }
  }

  if (process.platform === "win32") {
    const roots = [process.env.ProgramW6432, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean)
    for (const root of roots) {
      let versions = []
      try {
        versions = await readdir(path.join(root, "gs"))
      } catch {
        continue
      }
      for (const version of versions) {
        for (const exe of ["gswin64c.exe", "gswin32c.exe"]) {
          const candidate = path.join(root, "gs", version, "bin", exe)
          if (existsSync(candidate)) return candidate
        }
      }
    }
  }
  return null
}

/**
 * Conta os caracteres de texto "de verdade" que ainda existem no PDF, usando o device `txtwrite` do
 * Ghostscript — é a mesma informação que o Ctrl+F de um leitor usa. Rasterizado de verdade dá 0.
 * Devolve null quando não foi possível medir (o relatório então omite a linha).
 */
async function contarTexto(pdf, gs) {
  const saida = path.join(os.tmpdir(), `rasterizar-${process.pid}-${Date.now()}.txt`)
  try {
    await run(gs, ["-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=txtwrite", `-sOutputFile=${saida}`, pdf], {
      timeout: 5 * 60_000,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    })
    return (await readFile(saida, "utf8")).trim().length
  } catch {
    return null
  } finally {
    await rm(saida, { force: true }).catch(() => {})
  }
}

const usage = 'Uso: pnpm rasterizar "<arquivo.pdf>" [dpi]'
const input = process.argv[2]
if (!input) {
  console.error(usage)
  process.exit(1)
}

const dpi = Number(process.argv[3] ?? 300)
if (!Number.isFinite(dpi) || dpi < 72 || dpi > 1200) {
  console.error("O dpi precisa ser um número entre 72 e 1200 (padrão: 300).")
  process.exit(1)
}

const source = path.resolve(input)
if (!input.toLowerCase().endsWith(".pdf")) {
  console.error(`Não é um PDF: ${source}`)
  process.exit(1)
}
if (!existsSync(source)) {
  console.error(`Não achei o arquivo: ${source}`)
  process.exit(1)
}

const gs = await findGhostscript()
if (!gs) {
  console.error(
    [
      "Não encontrei o Ghostscript, que faz a rasterização.",
      "Windows: baixe o instalador em https://ghostscript.com/releases/gsdnld.html (ele não está no winget).",
      "macOS: `brew install ghostscript`. Linux: `sudo apt install ghostscript`.",
      "Se já instalou, feche e abra o terminal de novo; ou defina GS_PATH com o caminho do gswin64c/gs.",
    ].join("\n"),
  )
  process.exit(1)
}

const target = `${source.replace(/\.pdf$/i, "")}-rasterizado.pdf`
const args = [
  "-dSAFER",
  "-dBATCH",
  "-dNOPAUSE",
  "-sDEVICE=pdfimage24",
  `-r${Math.round(dpi)}`,
  "-dTextAlphaBits=4",
  "-dGraphicsAlphaBits=4",
  `-sOutputFile=${target}`,
  source,
]

console.log(`Rasterizando em ${Math.round(dpi)} dpi com ${gs}…`)
const started = Date.now()
let saida = ""
try {
  const result = await run(gs, args, { timeout: 10 * 60_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true })
  // O Ghostscript joga parte dos avisos no stdout e parte no stderr.
  saida = `${result.stdout ?? ""}\n${result.stderr ?? ""}`
} catch (error) {
  console.error(`O Ghostscript falhou: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}

// O Ghostscript pode terminar com código 0 mesmo sem gerar nada (PDF de entrada quebrado, por exemplo),
// então o arquivo é a única prova de que deu certo.
if (!existsSync(target)) {
  console.error("O Ghostscript terminou sem criar o arquivo. O que ele reclamou:")
  // Sem senhas na linha de comando aqui, a saída do programa pode ser mostrada.
  const detalhe = saida
    .split(/\r?\n/)
    .filter((linha) => linha.trim() && !/^(GPL Ghostscript|Copyright \(C\)|This software is supplied|see the file COPYING)/.test(linha))
    .join("\n")
    .trim()
  console.error(detalhe ? detalhe : "(não explicou o motivo)")
  console.error("Se o PDF de entrada estiver corrompido ou tiver senha de abertura, abra-o num leitor e salve de novo.")
  process.exit(1)
}

const tamanho = (bytes) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
const before = (await stat(source)).size
const after = (await stat(target)).size
const ratio = before > 0 ? after / before : 0

console.log("")
console.log(`Original:    ${tamanho(before)}`)
console.log(`Rasterizado: ${tamanho(after)}  (${ratio.toFixed(2)}× o original)`)
console.log(`Tempo:       ${((Date.now() - started) / 1000).toFixed(1)} s`)
console.log(`Arquivo:     ${target}`)

// Prova objetiva: conta o texto dos dois arquivos. É o que decide se o Ctrl+F ainda acha algo.
const textoAntes = await contarTexto(source, gs)
const textoDepois = await contarTexto(target, gs)
if (textoAntes !== null && textoDepois !== null) {
  console.log("")
  console.log(`Texto no original:    ${textoAntes} caracteres`)
  console.log(`Texto no rasterizado: ${textoDepois} caracteres`)
  if (textoDepois === 0) {
    console.log("Confirmado: o rasterizado não tem texto — Ctrl+F, selecionar e copiar não encontram nada nele.")
  } else if (textoDepois < textoAntes) {
    console.log("Sobrou texto no rasterizado: parte do documento continua sendo texto, não imagem.")
  } else {
    console.log("O rasterizado continua com o mesmo texto do original — a rasterização não aconteceu como esperado.")
  }
}

console.log("")
console.log("Abra os dois lado a lado: no rasterizado o texto vira imagem, então não dá para selecionar, copiar nem editar.")
console.log("Em documentos digitalizados, 150 dpi costuma bastar e gera um arquivo bem menor.")
