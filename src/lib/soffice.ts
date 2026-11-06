import { existsSync } from "node:fs"
import { readFile, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { AppError } from "./errors"
import { execWithTimeout, findInPath, succeeds, withTempDir } from "./exec"

const TIMEOUT_MS = 60_000
const FLATPAK_APP = "org.libreoffice.LibreOffice"

export interface SofficeLauncher {
  /** Programa chamado com execFile. */
  command: string
  /** Argumentos que vêm antes dos do LibreOffice (ex.: `flatpak run <app>`). */
  prefix: string[]
  /** Pasta base para temporários. O LibreOffice do Flatpak não enxerga /tmp. */
  tmpBase: string
  description: string
}

const STANDARD_PATHS: Record<string, string[]> = {
  win32: [
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
    "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
  ],
  darwin: ["/Applications/LibreOffice.app/Contents/MacOS/soffice"],
  linux: [
    "/usr/bin/soffice",
    "/usr/local/bin/soffice",
    "/usr/lib/libreoffice/program/soffice",
    "/usr/lib64/libreoffice/program/soffice",
    "/opt/libreoffice/program/soffice",
    "/snap/bin/libreoffice.soffice",
  ],
}

function flatpakTmpBase(): string {
  return path.join(os.homedir(), ".cache", "gerador-pdf")
}

/**
 * Procura o LibreOffice: SOFFICE_PATH → `soffice` no PATH → caminhos padrão
 * → Flatpak (Linux). Devolve null se não achar.
 */
export async function resolveSoffice(): Promise<SofficeLauncher | null> {
  const fromEnv = process.env.SOFFICE_PATH?.trim()
  if (fromEnv) {
    if (!existsSync(fromEnv)) return null
    return { command: fromEnv, prefix: [], tmpBase: os.tmpdir(), description: fromEnv }
  }

  const inPath = findInPath("soffice")
  if (inPath) {
    return { command: inPath, prefix: [], tmpBase: os.tmpdir(), description: inPath }
  }

  for (const candidate of STANDARD_PATHS[process.platform] ?? []) {
    if (existsSync(candidate)) {
      return { command: candidate, prefix: [], tmpBase: os.tmpdir(), description: candidate }
    }
  }

  if (process.platform === "linux") {
    // Dentro de outro Flatpak (ex.: terminal do VS Code Flatpak), fala com o sistema.
    if (existsSync("/.flatpak-info")) {
      const spawnHost = findInPath("flatpak-spawn")
      if (spawnHost && (await succeeds(spawnHost, ["--host", "flatpak", "info", FLATPAK_APP]))) {
        return {
          command: spawnHost,
          prefix: ["--host", "flatpak", "run", FLATPAK_APP],
          tmpBase: flatpakTmpBase(),
          description: `Flatpak ${FLATPAK_APP} (via flatpak-spawn)`,
        }
      }
    }
    const flatpak = findInPath("flatpak")
    if (flatpak && (await succeeds(flatpak, ["info", FLATPAK_APP]))) {
      return {
        command: flatpak,
        prefix: ["run", FLATPAK_APP],
        tmpBase: flatpakTmpBase(),
        description: `Flatpak ${FLATPAK_APP}`,
      }
    }
  }
  return null
}

function toFileUrl(dir: string): string {
  const normalized = dir.replace(/\\/g, "/")
  return `file://${normalized.startsWith("/") ? "" : "/"}${normalized}`
}

/** Converte com o LibreOffice (sem fila; quem chama controla a concorrência). */
export async function convertWithLibreOffice(
  docx: Buffer,
  launcher: SofficeLauncher,
): Promise<Buffer> {
  return withTempDir(launcher.tmpBase, async (dir) => {
    const input = path.join(dir, "modelo.docx")
    await writeFile(input, docx, { mode: 0o600 })

    const args = [
      ...launcher.prefix,
      `-env:UserInstallation=${toFileUrl(path.join(dir, "lo-profile"))}`,
      "--headless",
      "--norestore",
      "--convert-to",
      "pdf",
      "--outdir",
      dir,
      input,
    ]
    const { timedOut, error } = await execWithTimeout(launcher.command, args, TIMEOUT_MS)
    if (timedOut) {
      throw new AppError(
        "convert_timeout",
        "A conversão para PDF passou de 60 segundos e foi cancelada. Tente de novo; se persistir, feche outros programas ou simplifique o modelo.",
        504,
      )
    }

    const output = path.join(dir, "modelo.pdf")
    const info = await stat(output).catch(() => null)
    if (error || !info || info.size === 0) {
      throw new AppError(
        "convert_failed",
        "O LibreOffice não conseguiu converter o documento para PDF. Abra o modelo no Word e confira se ele não está protegido ou corrompido.",
        500,
      )
    }
    const pdf = await readFile(output)
    if (pdf.subarray(0, 4).toString("latin1") !== "%PDF") {
      throw new AppError("convert_failed", "A conversão gerou um arquivo inválido.", 500)
    }
    return pdf
  })
}
