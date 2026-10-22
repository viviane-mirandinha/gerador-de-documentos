import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

export type HistoryAction = "download" | "copy" | "telegram"

/** Só metadados: o PDF e os valores dos campos nunca são guardados. */
export interface HistoryEntry {
  /** Data e hora (ISO, UTC). */
  at: string
  document: string
  client: string
  action: HistoryAction
  /** Nome do botão do Telegram, quando for o caso. */
  destination?: string
}

export const MAX_HISTORY = 500

/** Histórico de documentos gerados: `config/historico.json` ou HISTORY_FILE. */
export function historyFile(): string {
  return (
    process.env.HISTORY_FILE?.trim() || path.join(/*turbopackIgnore: true*/ process.cwd(), "config", "historico.json")
  )
}

const ACTIONS: HistoryAction[] = ["download", "copy", "telegram"]

function clean(input: unknown): HistoryEntry[] {
  if (!Array.isArray(input)) return []
  const entries: HistoryEntry[] = []
  for (const item of input as Record<string, unknown>[]) {
    if (
      typeof item?.at === "string" &&
      typeof item.document === "string" &&
      typeof item.client === "string" &&
      ACTIONS.includes(item.action as HistoryAction)
    ) {
      entries.push({
        at: item.at,
        document: item.document,
        client: item.client,
        action: item.action as HistoryAction,
        destination: typeof item.destination === "string" ? item.destination : undefined,
      })
    }
  }
  return entries
}

/** Mais recentes primeiro. Sem arquivo (ou ilegível), lista vazia. */
export async function readHistory(): Promise<HistoryEntry[]> {
  try {
    const data = JSON.parse(await readFile(/*turbopackIgnore: true*/ historyFile(), "utf8")) as { entries?: unknown }
    return clean(data.entries)
  } catch {
    return []
  }
}

async function save(entries: HistoryEntry[]): Promise<void> {
  const file = historyFile()
  await mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(/*turbopackIgnore: true*/ temp, `${JSON.stringify({ entries }, null, 2)}\n`, "utf8")
  await rename(/*turbopackIgnore: true*/ temp, file)
}

// Uma gravação por vez, para dois envios seguidos não se sobrescreverem.
const globalQueue = globalThis as typeof globalThis & { __historyQueue?: Promise<unknown> }

/** Registra um documento gerado. Nunca falha: o histórico é um extra, não pode derrubar a geração. */
export function recordHistory(entry: Omit<HistoryEntry, "at">): Promise<void> {
  const job = async () => {
    try {
      const entries = await readHistory()
      entries.unshift({ ...entry, at: new Date().toISOString() })
      await save(entries.slice(0, MAX_HISTORY))
    } catch {
      // sem permissão ou disco cheio: segue sem registrar
    }
  }
  const next = (globalQueue.__historyQueue ?? Promise.resolve()).then(job, job)
  globalQueue.__historyQueue = next
  return next
}

export async function clearHistory(): Promise<void> {
  await save([])
}
