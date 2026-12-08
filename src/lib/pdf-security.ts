import { existsSync } from "node:fs"
import { readdir, readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { AppError } from "./errors"
import { execWithTimeout, findInPath, withTempDir } from "./exec"
import type { PdfSecurityConfig } from "./pdf-security-policy"
import { readPdfSecurity } from "./pdf-security-store"

// Deixa o PDF pronto para entregar: criptografado com senha de dono (sem edição) e, se pedido, com as
// anotações achatadas no conteúdo da página. Quem faz o trabalho é o qpdf, um programa à parte.

const TIMEOUT_MS = 60_000

export interface QpdfLauncher {
  command: string
  description: string
}

/** Pastas padrão do Windows, onde o instalador do qpdf costuma deixar o programa. */
async function findQpdfInProgramFiles(): Promise<string | null> {
  if (process.platform !== "win32") return null
  const roots = [process.env.ProgramW6432, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
  for (const root of roots) {
    if (!root) continue
    let entries: string[]
    try {
      entries = await readdir(/*turbopackIgnore: true*/ root)
    } catch {
      continue
    }
    for (const name of entries) {
      if (!/^qpdf/i.test(name)) continue
      const candidate = path.join(root, name, "bin", "qpdf.exe")
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

/**
 * Procura o qpdf: QPDF_PATH, depois o PATH, depois as pastas padrão do Windows. `null` quando não achou.
 */
export async function resolveQpdf(): Promise<QpdfLauncher | null> {
  const fromEnv = process.env.QPDF_PATH?.trim()
  if (fromEnv) {
    if (!existsSync(fromEnv)) return null
    return { command: fromEnv, description: fromEnv }
  }
  const inPath = findInPath("qpdf")
  if (inPath) return { command: inPath, description: inPath }
  const installed = await findQpdfInProgramFiles()
  if (installed) return { command: installed, description: installed }
  return null
}

export function noQpdfError(): AppError {
  return new AppError(
    "no_qpdf",
    [
      "Não encontrei o qpdf, o programa que deixa o PDF gerado sem edição (senha de dono).",
      "Instale: `winget install QPDF.QPDF` no Windows, `brew install qpdf` no macOS ou `sudo apt install qpdf` no Linux.",
      "Se já instalou, feche e abra este programa de novo; se o qpdf estiver em outro lugar, defina QPDF_PATH com o caminho do qpdf.",
      "Para gerar PDFs sem essa proteção, desligue em Configurações → Proteção do PDF.",
    ].join(" "),
    503,
  )
}

/**
 * Argumentos do qpdf que criptografam `input` em `output`.
 * `--modify=none` já barra anotar, preencher formulário, montar páginas e qualquer outra alteração;
 * `--extract=n` barra copiar texto e imagens; `--print` decide a impressão.
 */
export function encryptArgs(config: PdfSecurityConfig, input: string, output: string): string[] {
  return [
    "--encrypt",
    config.userPassword,
    config.ownerPassword,
    "256",
    `--print=${config.allowPrinting ? "full" : "none"}`,
    "--modify=none",
    "--extract=n",
    "--",
    input,
    output,
  ]
}

export interface PdfSecurityDeps {
  readConfig(): Promise<PdfSecurityConfig>
  resolveQpdf(): Promise<QpdfLauncher | null>
  exec(command: string, args: string[], timeoutMs: number): Promise<{ timedOut: boolean; error: Error | null }>
  tempRoot(): string
}

const defaultDeps: PdfSecurityDeps = {
  readConfig: readPdfSecurity,
  resolveQpdf,
  exec: execWithTimeout,
  tempRoot: () => os.tmpdir(),
}

/**
 * Devolve o PDF pronto para entregar. Sem a proteção ligada, devolve o arquivo como veio.
 * Se a proteção está ligada e o qpdf não existe, falha com instruções: nunca entrega um PDF sem proteção
 * por engano.
 */
export async function protectPdf(pdf: Buffer, deps: PdfSecurityDeps = defaultDeps): Promise<Buffer> {
  const config = await deps.readConfig()
  if (!config.enabled) return pdf
  const qpdf = await deps.resolveQpdf()
  if (!qpdf) throw noQpdfError()
  return withTempDir(deps.tempRoot(), async (dir) => {
    const input = path.join(dir, "entrada.pdf")
    const output = path.join(dir, "protegido.pdf")
    // 0600: o PDF tem dados do cliente; ninguém mais na máquina precisa lê-lo.
    await writeFile(/*turbopackIgnore: true*/ input, pdf, { mode: 0o600 })

    // Achatar é um extra: se este qpdf não souber fazer, o PDF ainda sai protegido.
    let source = input
    if (config.flatten) {
      const flattened = path.join(dir, "achatado.pdf")
      const result = await deps.exec(
        qpdf.command,
        ["--flatten-annotations=all", input, flattened],
        TIMEOUT_MS,
      )
      if (!result.timedOut && !result.error && existsSync(flattened)) source = flattened
    }

    const result = await deps.exec(qpdf.command, encryptArgs(config, source, output), TIMEOUT_MS)
    // Nunca repassar a mensagem do processo: ela repete a linha de comando, com as senhas.
    if (result.timedOut) {
      throw new AppError(
        "pdf_security_failed",
        "O qpdf passou do tempo ao proteger o PDF. Feche outros programas pesados e gere de novo.",
        504,
      )
    }
    if (result.error) {
      throw new AppError(
        "pdf_security_failed",
        "O qpdf não conseguiu proteger o PDF. Gere de novo e, se continuar, confira a instalação do qpdf (Configurações → Verificações).",
        500,
      )
    }

    const protectedPdf = await readFile(/*turbopackIgnore: true*/ output)
    if (protectedPdf.subarray(0, 4).toString("latin1") !== "%PDF") {
      throw new AppError(
        "pdf_security_failed",
        "O qpdf respondeu, mas o arquivo protegido não é um PDF. Gere o documento de novo.",
        500,
      )
    }
    return protectedPdf
  })
}
