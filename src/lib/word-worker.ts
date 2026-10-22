import { execFile, spawn, type ChildProcess } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { createInterface } from "node:readline"

// Mantém UM Word aberto (invisível) e um PowerShell esperando pedidos, em vez de abrir e fechar o Word a cada
// conversão. Abrir o Word é a parte mais lenta: com ele aquecido, cada PDF sai em cerca de meio segundo.

const START_TIMEOUT_MS = 30_000
/** Sem pedidos por este tempo, o Word é fechado (e abre de novo no próximo PDF). */
const IDLE_MS = 10 * 60 * 1000

/**
 * Lê linhas `entrada|saída` do stdin e responde `OK` ou `ERR <código>`. Só texto ASCII na saída.
 * Fecha o Word no fim só se foi o worker quem o abriu (sem outros documentos abertos).
 */
const SCRIPT = `$ErrorActionPreference = 'Stop'
$before = @(Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$word = New-Object -ComObject Word.Application
$after = @(Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$fresh = @($after | Where-Object { $before -notcontains $_ })
$wordPid = 0
if ($fresh.Count -eq 1) { $wordPid = $fresh[0] }
$startDocs = $word.Documents.Count
if ($startDocs -eq 0) { $word.Visible = $false }
$word.DisplayAlerts = 0
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)
[Console]::Out.WriteLine("READY $wordPid")
# O finally fecha o Word também quando o servidor é derrubado de repente (o pipe quebra e a leitura falha).
try {
  while ($true) {
    $line = $reader.ReadLine()
    if ($line -eq $null -or $line -eq 'QUIT') { break }
    $parts = $line.Split('|')
    $doc = $null
    try {
      $doc = $word.Documents.Open($parts[0], $false, $true, $false)
      $doc.ExportAsFixedFormat($parts[1], 17)
      [Console]::Out.WriteLine('OK')
    } catch {
      [Console]::Out.WriteLine('ERR ' + $_.Exception.HResult)
    } finally {
      if ($doc -ne $null) { try { $doc.Close(0) } catch {} }
    }
  }
} finally {
  try { if ($startDocs -eq 0 -and $word.Documents.Count -eq 0) { $word.Quit() } } catch {}
}
`

interface Worker {
  child: ChildProcess
  /** Processo do Word aberto por este worker (0 se o Word já estava aberto antes). */
  wordPid: number
  request(input: string, output: string, timeoutMs: number): Promise<"ok" | "error" | "timeout">
  stop(): void
}

const globals = globalThis as typeof globalThis & { __wordWorker?: Promise<Worker | null> }

function killQuietly(pid: number | undefined): void {
  if (!pid) return
  try {
    process.kill(pid, "SIGKILL")
  } catch {
    // já saiu
  }
}

// --- Words esquecidos --------------------------------------------------------
// Se o servidor for derrubado de repente (janela fechada, Stop-Process), o PowerShell morre sem fechar o Word.
// Cada Word aberto fica anotado com o PID do servidor; o próximo servidor fecha os que ficaram sem dono.

const workDir = () => path.join(os.tmpdir(), "gerador-pdf-word")
const registryFile = () => path.join(workDir(), "abertos.txt")

interface Entry {
  server: number
  word: number
}

async function readRegistry(): Promise<Entry[]> {
  try {
    return (await readFile(registryFile(), "utf8"))
      .split("\n")
      .map((line) => /^(\d+) (\d+)$/.exec(line.trim()))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => ({ server: Number(m[1]), word: Number(m[2]) }))
  } catch {
    return []
  }
}

async function writeRegistry(entries: Entry[]): Promise<void> {
  await writeFile(registryFile(), entries.map((e) => `${e.server} ${e.word}`).join("\n"), "utf8").catch(() => undefined)
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/** Confere pelo nome que o PID ainda é um Word (PIDs são reaproveitados pelo Windows). */
function isWordProcess(pid: number): Promise<boolean> {
  return new Promise((resolve) => {
    execFile("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { windowsHide: true, timeout: 10_000 }, (error, out) =>
      resolve(!error && /WINWORD\.EXE/i.test(out)),
    )
  })
}

async function forget(wordPid: number): Promise<void> {
  if (wordPid) await writeRegistry((await readRegistry()).filter((e) => !(e.server === process.pid && e.word === wordPid)))
}

async function reapOrphans(): Promise<void> {
  const keep: Entry[] = []
  for (const entry of await readRegistry()) {
    if (entry.server === process.pid || processAlive(entry.server)) keep.push(entry)
    else if (await isWordProcess(entry.word)) killQuietly(entry.word)
  }
  await writeRegistry(keep)
}

async function start(): Promise<Worker | null> {
  const dir = workDir()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await reapOrphans()
  const script = path.join(dir, `worker-${process.pid}.ps1`)
  await writeFile(script, SCRIPT, "utf8")

  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
    { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
  )
  const lines = createInterface({ input: child.stdout! })
  const waiting: ((line: string) => void)[] = []
  lines.on("line", (line) => waiting.shift()?.(line.trim()))

  const nextLine = (timeoutMs: number): Promise<string | null> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => {
        const index = waiting.indexOf(handler)
        if (index >= 0) waiting.splice(index, 1)
        resolve(null)
      }, timeoutMs)
      const handler = (line: string) => {
        clearTimeout(timer)
        resolve(line)
      }
      waiting.push(handler)
      child.once("exit", () => handler(""))
    })

  const ready = await nextLine(START_TIMEOUT_MS)
  const match = ready ? /^READY (\d+)$/.exec(ready) : null
  if (!match) {
    child.kill("SIGKILL")
    return null
  }
  const wordPid = Number(match[1])
  if (wordPid) await writeRegistry([...(await readRegistry()), { server: process.pid, word: wordPid }])

  let idle: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const worker: Worker = {
    child,
    wordPid,
    async request(input, output, timeoutMs) {
      clearTimeout(idle)
      child.stdin!.write(`${input}|${output}\n`, "utf8")
      const answer = await nextLine(timeoutMs)
      idle = setTimeout(() => worker.stop(), IDLE_MS)
      idle.unref()
      if (answer === null) return "timeout"
      return answer === "OK" ? "ok" : "error"
    },
    stop() {
      if (stopped) return
      stopped = true
      clearTimeout(idle)
      // Pede para sair com jeito (fecha o Word); se não sair, derruba.
      try {
        child.stdin!.write("QUIT\n")
        child.stdin!.end()
      } catch {
        // já fechado
      }
      const force = setTimeout(() => {
        child.kill("SIGKILL")
        killQuietly(wordPid)
      }, 10_000)
      force.unref()
      child.once("exit", () => clearTimeout(force))
      globals.__wordWorker = undefined
    },
  }
  child.once("exit", () => {
    stopped = true
    clearTimeout(idle)
    globals.__wordWorker = undefined
    // Saiu direito (QUIT ou fim da entrada): o Word fechou junto. Em saída abrupta o registro continua, para o próximo servidor limpar.
    if (child.exitCode === 0) void forget(wordPid)
  })
  child.unref()
  idle = setTimeout(() => worker.stop(), IDLE_MS)
  idle.unref()
  return worker
}

/** O worker em uso (abre o Word na primeira vez). `null` se não deu para abrir: quem chama usa o método lento. */
export function getWordWorker(): Promise<Worker | null> {
  globals.__wordWorker ??= start().catch(() => null)
  return globals.__wordWorker
}

/** Derruba o worker e o Word que ele abriu (usado quando uma conversão trava). */
export function killWordWorker(worker: Worker): void {
  worker.child.kill("SIGKILL")
  killQuietly(worker.wordPid)
  void forget(worker.wordPid)
  globals.__wordWorker = undefined
}

/** Abre o Word antes de precisar, para o primeiro PDF não pagar a abertura. */
export function warmUpWord(): void {
  if (process.platform === "win32") void getWordWorker()
}
