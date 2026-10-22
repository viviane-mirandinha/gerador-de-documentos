import { execFile, type ChildProcess, type ExecFileOptions } from "node:child_process"
import { accessSync, constants, existsSync } from "node:fs"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import path from "node:path"

export function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function findInPath(name: string): string | null {
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""]
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext)
      if (existsSync(candidate) && isExecutable(candidate)) return candidate
    }
  }
  return null
}

/** Roda um comando curto e diz se terminou com sucesso (usado só para detecção). */
export function succeeds(command: string, args: string[], timeout = 15_000): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout, windowsHide: true }, (error) => resolve(!error))
  })
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return
  try {
    if (process.platform === "win32") child.kill("SIGKILL")
    else process.kill(-child.pid, "SIGKILL")
  } catch {
    child.kill("SIGKILL")
  }
}

/** execFile com timeout que mata o processo e os filhos. Nunca usa shell. */
export function execWithTimeout(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ timedOut: boolean; error: Error | null }> {
  return new Promise((resolve) => {
    let timedOut = false
    const child = execFile(
      command,
      args,
      // `detached` existe em runtime (vai para spawn), mas falta nos tipos de execFile.
      { windowsHide: true, detached: process.platform !== "win32" } as ExecFileOptions,
      (error: Error | null) => {
        clearTimeout(timer)
        resolve({ timedOut, error })
      },
    )
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child)
    }, timeoutMs)
  })
}

/** Cria uma pasta única em `base`, roda `fn` e apaga a pasta no `finally`. */
export async function withTempDir<T>(base: string, fn: (dir: string) => Promise<T>): Promise<T> {
  await mkdir(base, { recursive: true, mode: 0o700 })
  const dir = await mkdtemp(path.join(base, "gerador-pdf-"))
  try {
    return await fn(dir)
  } finally {
    // O Word demora um instante para soltar o arquivo depois de fechá-lo (EBUSY): tenta de novo e,
    // se ainda assim não der, deixa para o sistema limpar a pasta temporária em vez de derrubar o PDF.
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined)
  }
}
