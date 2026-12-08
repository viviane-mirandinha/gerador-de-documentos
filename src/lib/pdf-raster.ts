import { existsSync } from "node:fs"
import { readdir, readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { AppError } from "./errors"
import { execWithTimeout, findInPath, withTempDir } from "./exec"

// Deixa o PDF como imagem: cada página vira um desenho, então o texto deixa de aparecer no Ctrl+F e não
// pode ser selecionado, copiado nem editado. Quem faz o trabalho é o Ghostscript, um programa à parte.

/**
 * DPI padrão: texto nítido para ler e imprimir (200 dpi) com cerca de 2 MB por página num documento comum.
 * Em 300 dpi a qualidade sobe pouco e o arquivo fica quase o dobro.
 */
export const DEFAULT_RASTER_DPI = 200
export const MIN_RASTER_DPI = 72
export const MAX_RASTER_DPI = 1200
const TIMEOUT_MS = 5 * 60_000

export interface GhostscriptLauncher {
  command: string
  description: string
}

/** Pastas padrão do Windows, onde o instalador do Ghostscript deixa o programa. */
async function findGhostscriptInProgramFiles(): Promise<string | null> {
  if (process.platform !== "win32") return null
  const roots = [process.env.ProgramW6432, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
  for (const root of roots) {
    if (!root) continue
    let versions: string[]
    try {
      versions = await readdir(/*turbopackIgnore: true*/ path.join(root, "gs"))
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
  return null
}

/**
 * Procura o Ghostscript: GS_PATH, depois o PATH, depois as pastas padrão do Windows. `null` quando não achou.
 */
export async function resolveGhostscript(): Promise<GhostscriptLauncher | null> {
  const fromEnv = process.env.GS_PATH?.trim()
  if (fromEnv) return existsSync(fromEnv) ? { command: fromEnv, description: fromEnv } : null
  for (const name of process.platform === "win32" ? ["gswin64c", "gswin32c", "gs"] : ["gs"]) {
    const inPath = findInPath(name)
    if (inPath) return { command: inPath, description: inPath }
  }
  const installed = await findGhostscriptInProgramFiles()
  return installed ? { command: installed, description: installed } : null
}

export function noGhostscriptError(): AppError {
  return new AppError(
    "no_ghostscript",
    [
      "Não encontrei o Ghostscript, o programa que transforma o PDF em imagem (rasterização).",
      "No Windows, baixe o instalador em https://ghostscript.com/releases/gsdnld.html (ele não está no winget).",
      "No macOS: `brew install ghostscript`. No Linux: `sudo apt install ghostscript`.",
      "Se já instalou, feche e abra este programa de novo; se o Ghostscript estiver em outra pasta, defina GS_PATH com o caminho do gswin64c (Windows) ou do gs.",
      "Para gerar o PDF com texto de verdade, desmarque \"Rasterizar o PDF\" na tela de revisão.",
    ].join(" "),
    503,
  )
}

/**
 * Argumentos do Ghostscript que rasterizam `input` em `output`. O device `pdfimage24` grava as páginas
 * como imagem colorida, mantendo o tamanho e a quantidade de páginas do original.
 */
export function rasterArgs(dpi: number, input: string, output: string): string[] {
  return [
    "-dSAFER",
    "-dBATCH",
    "-dNOPAUSE",
    "-sDEVICE=pdfimage24",
    `-r${Math.round(dpi)}`,
    "-dTextAlphaBits=4",
    "-dGraphicsAlphaBits=4",
    `-sOutputFile=${output}`,
    input,
  ]
}

/** Confere o dpi pedido (72–1200) e devolve um número inteiro. Vazio = o padrão. */
export function parseRasterDpi(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") return DEFAULT_RASTER_DPI
  const dpi = Number(raw)
  if (!Number.isFinite(dpi) || dpi < MIN_RASTER_DPI || dpi > MAX_RASTER_DPI) {
    throw new AppError(
      "bad_request",
      `O dpi da rasterização precisa ser um número entre ${MIN_RASTER_DPI} e ${MAX_RASTER_DPI} (padrão: ${DEFAULT_RASTER_DPI}).`,
    )
  }
  return Math.round(dpi)
}

export interface RasterDeps {
  resolveGhostscript(): Promise<GhostscriptLauncher | null>
  exec(command: string, args: string[], timeoutMs: number): Promise<{ timedOut: boolean; error: Error | null }>
  tempRoot(): string
}

const defaultDeps: RasterDeps = {
  resolveGhostscript,
  exec: execWithTimeout,
  tempRoot: () => os.tmpdir(),
}

/**
 * Devolve o PDF com cada página transformada em imagem. Sem o Ghostscript, falha com instruções: nunca
 * entrega o PDF com texto achando que rasterizou.
 */
export async function rasterizePdf(
  pdf: Buffer,
  dpi: number = DEFAULT_RASTER_DPI,
  deps: RasterDeps = defaultDeps,
): Promise<Buffer> {
  const gs = await deps.resolveGhostscript()
  if (!gs) throw noGhostscriptError()
  return withTempDir(deps.tempRoot(), async (dir) => {
    const input = path.join(dir, "entrada.pdf")
    const output = path.join(dir, "rasterizado.pdf")
    // 0600: o PDF tem dados do cliente; ninguém mais na máquina precisa lê-lo.
    await writeFile(/*turbopackIgnore: true*/ input, pdf, { mode: 0o600 })

    const result = await deps.exec(gs.command, rasterArgs(dpi, input, output), TIMEOUT_MS)
    if (result.timedOut) {
      throw new AppError(
        "raster_failed",
        "O Ghostscript passou do tempo ao transformar o PDF em imagem. Feche outros programas pesados e gere de novo, ou desmarque a rasterização.",
        504,
      )
    }
    if (result.error) {
      throw new AppError(
        "raster_failed",
        "O Ghostscript não conseguiu transformar o PDF em imagem. Gere o documento de novo e, se continuar, confira a instalação do Ghostscript (Configurações → Verificações) ou desmarque a rasterização.",
        500,
      )
    }

    // O Ghostscript pode terminar com código 0 sem gerar nada (PDF de entrada quebrado, por exemplo),
    // então o arquivo é a única prova de que deu certo.
    let rasterized: Buffer
    try {
      rasterized = await readFile(/*turbopackIgnore: true*/ output)
    } catch {
      throw new AppError(
        "raster_failed",
        "O Ghostscript terminou sem criar o PDF em imagem. Gere o documento de novo e, se continuar, desmarque a rasterização.",
        500,
      )
    }
    if (rasterized.subarray(0, 4).toString("latin1") !== "%PDF") {
      throw new AppError(
        "raster_failed",
        "O Ghostscript respondeu, mas o arquivo em imagem não é um PDF. Gere o documento de novo ou desmarque a rasterização.",
        500,
      )
    }
    return rasterized
  })
}
