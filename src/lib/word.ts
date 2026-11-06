import { existsSync } from "node:fs"
import { readFile, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { AppError } from "./errors"
import { execWithTimeout, succeeds, withTempDir } from "./exec"
import { getWordWorker, killWordWorker } from "./word-worker"

const TIMEOUT_MS = 60_000

/** Exporta para PDF pela automação (COM) do Word. Só fecha o Word se não havia outros documentos abertos. */
const POWERSHELL_SCRIPT = `param([string]$InPath, [string]$OutPath)
$ErrorActionPreference = 'Stop'
$word = $null
$doc = $null
$opened = 0
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $opened = $word.Documents.Count
  $doc = $word.Documents.Open($InPath, $false, $true, $false)
  $doc.ExportAsFixedFormat($OutPath, 17)
} finally {
  if ($doc -ne $null) { try { $doc.Close(0) } catch {} }
  if ($word -ne $null) {
    try { if ($opened -eq 0 -and $word.Documents.Count -eq 0) { $word.Quit() } } catch {}
  }
}
`

const APPLESCRIPT = `on run argv
  set inPath to item 1 of argv
  set outPath to item 2 of argv
  tell application "Microsoft Word"
    open POSIX file inPath
    set theDoc to active document
    save as theDoc file name outPath file format format PDF
    close theDoc saving no
  end tell
end run
`

export type WordPlatform = "win32" | "darwin"

const WINDOWS_WORD_DIRS = [
  "Microsoft Office\\root\\Office16",
  "Microsoft Office\\root\\Office15",
  "Microsoft Office\\Office16",
  "Microsoft Office\\Office15",
  "Microsoft Office\\Office14",
]

/** Detecta o Microsoft Word instalado (Windows ou macOS). Linux não tem Word nativo. */
export async function detectWord(): Promise<WordPlatform | null> {
  if (process.platform === "darwin") {
    return existsSync("/Applications/Microsoft Word.app") ? "darwin" : null
  }
  if (process.platform !== "win32") return null

  // Registro: vale para Office instalado por MSI, Click-to-Run e Microsoft 365.
  if (await succeeds("reg", ["query", "HKCR\\Word.Application", "/ve"], 10_000)) return "win32"

  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramW6432]
  for (const root of roots) {
    if (!root) continue
    for (const dir of WINDOWS_WORD_DIRS) {
      if (existsSync(path.join(root, dir, "WINWORD.EXE"))) return "win32"
    }
  }
  return null
}

function failed(): AppError {
  return new AppError(
    "convert_failed",
    "O Microsoft Word não conseguiu converter o documento para PDF. Ele pode estar com uma janela aberta pedindo algo (ativação, atualização) ou o modelo está protegido/corrompido.",
    500,
  )
}

/** Converte com o Word instalado (sem fila; quem chama controla a concorrência). */
export async function convertWithWord(docx: Buffer, platform: WordPlatform): Promise<Buffer> {
  return withTempDir(os.tmpdir(), async (dir) => {
    const input = path.join(dir, "modelo.docx")
    const output = path.join(dir, "modelo.pdf")
    await writeFile(input, docx, { mode: 0o600 })

    if (platform === "win32") {
      // Caminho rápido: um Word já aberto e esperando (veja word-worker.ts).
      const worker = await getWordWorker()
      if (worker) {
        const outcome = await worker.request(input, output, TIMEOUT_MS)
        if (outcome === "timeout") {
          killWordWorker(worker)
          throw new AppError("convert_timeout", "A conversão pelo Word passou de 60 segundos e foi cancelada.", 504)
        }
        const info = await stat(output).catch(() => null)
        if (outcome === "error" || !info || info.size === 0) throw failed()
        const pdf = await readFile(output)
        if (pdf.subarray(0, 4).toString("latin1") !== "%PDF") throw failed()
        return pdf
      }
    }

    let result
    if (platform === "win32") {
      const script = path.join(dir, "word-to-pdf.ps1")
      await writeFile(script, POWERSHELL_SCRIPT, "utf8")
      result = await execWithTimeout(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          script,
          input,
          output,
        ],
        TIMEOUT_MS,
      )
    } else {
      const script = path.join(dir, "word-to-pdf.applescript")
      await writeFile(script, APPLESCRIPT, "utf8")
      result = await execWithTimeout("osascript", [script, input, output], TIMEOUT_MS)
    }

    if (result.timedOut) {
      throw new AppError(
        "convert_timeout",
        "A conversão pelo Word passou de 60 segundos e foi cancelada.",
        504,
      )
    }
    const info = await stat(output).catch(() => null)
    if (result.error || !info || info.size === 0) throw failed()
    const pdf = await readFile(output)
    if (pdf.subarray(0, 4).toString("latin1") !== "%PDF") throw failed()
    return pdf
  })
}
