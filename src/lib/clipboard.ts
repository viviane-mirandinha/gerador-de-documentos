import { spawn } from "node:child_process"
import { existsSync, rmSync } from "node:fs"
import { mkdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"

import { AppError } from "./errors"
import { findInPath, succeeds } from "./exec"

const TIMEOUT_MS = 15_000

export interface CopyCommand {
  command: string
  args: string[]
  /** Texto enviado na entrada do comando (wl-copy, xclip). */
  stdin?: string
  env?: Record<string, string>
}

export interface CopyEnv {
  platform: NodeJS.Platform
  desktop: string
  wayland: boolean
  /** Ferramentas achadas (nome → caminho do programa), já com `flatpak-spawn --host` se for o caso. */
  tools: Partial<Record<"wl-copy" | "xclip", string[]>>
}

/**
 * Monta o comando que coloca o ARQUIVO (não o texto) na área de transferência do sistema,
 * para colar no Explorer/Finder/gerenciador de arquivos, e-mail, WhatsApp, etc.
 */
export function planCopy(file: string, env: CopyEnv): CopyCommand | null {
  if (env.platform === "win32") {
    return {
      command: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-Command", "Set-Clipboard -LiteralPath $env:GPDF_FILE"],
      env: { GPDF_FILE: file },
    }
  }
  if (env.platform === "darwin") {
    return {
      command: "osascript",
      args: [
        "-e",
        "on run argv",
        "-e",
        "set the clipboard to (POSIX file (item 1 of argv))",
        "-e",
        "end run",
        file,
      ],
    }
  }

  const url = pathToFileURL(file).href
  // GNOME Files só cola arquivo neste formato; os demais entendem text/uri-list.
  const gnome = /gnome|unity|cinnamon|budgie|pantheon/i.test(env.desktop)
  const mime = gnome ? "x-special/gnome-copied-files" : "text/uri-list"
  const stdin = gnome ? `copy\n${url}` : `${url}\n`

  const wl = env.tools["wl-copy"]
  const xclip = env.tools["xclip"]
  if (env.wayland && wl) {
    return { command: wl[0], args: [...wl.slice(1), "--type", mime], stdin }
  }
  if (xclip) {
    return { command: xclip[0], args: [...xclip.slice(1), "-selection", "clipboard", "-t", mime], stdin }
  }
  if (wl) return { command: wl[0], args: [...wl.slice(1), "--type", mime], stdin }
  return null
}

async function detectEnv(): Promise<CopyEnv> {
  const env: CopyEnv = {
    platform: process.platform,
    desktop: process.env.XDG_CURRENT_DESKTOP ?? "",
    wayland: Boolean(process.env.WAYLAND_DISPLAY),
    tools: {},
  }
  if (process.platform !== "linux") return env

  const insideFlatpak = existsSync("/.flatpak-info")
  const hostSpawn = insideFlatpak ? findInPath("flatpak-spawn") : null
  for (const tool of ["wl-copy", "xclip"] as const) {
    const local = findInPath(tool)
    if (local) {
      env.tools[tool] = [local]
    } else if (hostSpawn && (await succeeds(hostSpawn, ["--host", "which", tool], 5_000))) {
      env.tools[tool] = [hostSpawn, "--host", tool]
    }
  }
  return env
}

function run(cmd: CopyCommand): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(cmd.command, cmd.args, {
      stdio: ["pipe", "ignore", "ignore"],
      env: { ...process.env, ...cmd.env },
      windowsHide: true,
    })
    const timer = setTimeout(() => {
      child.kill("SIGKILL")
      resolve(false)
    }, TIMEOUT_MS)
    child.on("error", () => {
      clearTimeout(timer)
      resolve(false)
    })
    // wl-copy e xclip viram processo de fundo: o que importa é o pai terminar bem.
    child.on("exit", (code) => {
      clearTimeout(timer)
      resolve(code === 0)
    })
    child.stdin.on("error", () => undefined)
    child.stdin.end(cmd.stdin ?? "")
  })
}

// --- arquivo que fica na área de transferência ----------------------------------

/**
 * A área de transferência guarda só o CAMINHO do arquivo, então ele precisa existir até alguém colar.
 * Fica numa única pasta temporária, trocada a cada cópia e apagada quando o servidor encerra.
 */
function clipboardDir(): string {
  const base = existsSync("/.flatpak-info")
    ? path.join(os.homedir(), ".cache", "gerador-pdf")
    : os.tmpdir()
  return path.join(base, "gerador-pdf-clipboard")
}

const state = globalThis as typeof globalThis & { __clipboardCleanup?: boolean }

function registerCleanup(): void {
  if (state.__clipboardCleanup) return
  state.__clipboardCleanup = true
  const cleanup = () => {
    try {
      rmSync(clipboardDir(), { recursive: true, force: true })
    } catch {
      /* melhor esforço */
    }
  }
  cleanup() // sobras de uma execução anterior
  process.once("exit", cleanup)
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      cleanup()
      process.exit(0)
    })
  }
}

/** Salva o PDF e o coloca na área de transferência como arquivo. Devolve o nome copiado. */
export async function copyPdfToClipboard(pdf: Buffer, fileName: string): Promise<string> {
  registerCleanup()
  const env = await detectEnv()
  const dir = clipboardDir()
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, fileName)
  await writeFile(file, pdf, { mode: 0o600 })

  const plan = planCopy(file, env)
  if (!plan) {
    await rm(dir, { recursive: true, force: true })
    throw new AppError(
      "clipboard_unavailable",
      "Não encontrei como copiar arquivos para a área de transferência neste sistema. No Linux, instale `wl-clipboard` (Wayland) ou `xclip` (X11). Enquanto isso, use o botão de baixar.",
      503,
    )
  }
  if (!(await run(plan))) {
    await rm(dir, { recursive: true, force: true })
    throw new AppError(
      "clipboard_unavailable",
      "Não consegui colocar o arquivo na área de transferência. Use o botão de baixar.",
      500,
    )
  }
  return fileName
}
