import { readFile } from "node:fs/promises"
import path from "node:path"
// Tudo vem do índice do pacote: importar subcaminhos carrega o GramJS em duas cópias e quebra o instanceof.
import { client as tgClient, sessions, TelegramClient } from "telegram"

import { AppError } from "./errors"

/** Limite da legenda de um documento no Telegram. */
export const MAX_CAPTION = 1024
const TIMEOUT_MS = 90_000

export interface TelegramConfig {
  apiId: number
  apiHash: string
  /** Sessão do usuário (StringSession): equivale a estar logado na conta. Nunca sai do servidor. */
  session: string
  /** Id do chat (ou "me" para as Mensagens salvas). */
  chatId: string
  chatTitle: string
  username?: string
}

/** Arquivo com a sessão: `config/.tg-3b8d51.dat` ou TELEGRAM_FILE. Criado por `pnpm telegram`. */
export function telegramFile(): string {
  return (
    process.env.TELEGRAM_FILE?.trim() ||
    path.join(/*turbopackIgnore: true*/ process.cwd(), "config", ".tg-3b8d51.dat")
  )
}

export async function readTelegramConfig(): Promise<TelegramConfig | null> {
  try {
    const data = JSON.parse(await readFile(/*turbopackIgnore: true*/ telegramFile(), "utf8")) as Partial<TelegramConfig>
    if (
      typeof data.apiId === "number" &&
      typeof data.apiHash === "string" &&
      typeof data.session === "string" &&
      typeof data.chatId === "string" &&
      typeof data.chatTitle === "string" &&
      data.apiHash &&
      data.session &&
      data.chatId
    ) {
      return data as TelegramConfig
    }
  } catch {
    // sem arquivo ou ilegível: não configurado
  }
  return null
}

function failure(error: unknown): AppError {
  const message = String((error as { errorMessage?: string })?.errorMessage ?? (error as Error)?.message ?? "")
  // Só o código do Telegram vai para o log, nunca o conteúdo.
  console.error("[gerador-pdf] telegram", message.slice(0, 60))
  const flood = /FLOOD_WAIT_(\d+)/.exec(message)
  if (flood) {
    return new AppError("telegram_failed", `O Telegram pediu para esperar ${flood[1]} s antes de enviar de novo.`, 429)
  }
  if (/AUTH_KEY|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED/.test(message)) {
    return new AppError("telegram_failed", "A sessão do Telegram expirou. Rode `pnpm telegram` para entrar de novo.", 502)
  }
  if (/CHAT_WRITE_FORBIDDEN|USER_BANNED_IN_CHANNEL|CHAT_RESTRICTED/.test(message)) {
    return new AppError("telegram_failed", "Sua conta não pode escrever nesse chat.", 502)
  }
  if (message === "timeout") {
    return new AppError("telegram_failed", "O Telegram demorou demais para responder. Tente de novo.", 504)
  }
  return new AppError("telegram_failed", "Não consegui enviar para o Telegram. Tente de novo.", 502)
}

// Um envio por vez: evita sessões abertas em paralelo e rajadas que o Telegram limita.
let queue: Promise<unknown> = Promise.resolve()

/** Envia o PDF como documento, com a legenda, numa única mensagem do usuário para o chat escolhido. */
export function sendPdfToTelegram(
  config: TelegramConfig,
  pdf: Buffer,
  fileName: string,
  caption: string,
): Promise<void> {
  if (caption.length > MAX_CAPTION) {
    return Promise.reject(
      new AppError("bad_request", `A mensagem passa de ${MAX_CAPTION} caracteres (limite do Telegram para legendas).`),
    )
  }
  const run = queue.then(() => send(config, pdf, fileName, caption))
  queue = run.catch(() => undefined)
  return run
}

async function send(config: TelegramConfig, pdf: Buffer, fileName: string, caption: string): Promise<void> {
  const client = new TelegramClient(new sessions.StringSession(config.session), config.apiId, config.apiHash, {
    connectionRetries: 2,
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      (async () => {
        await client.connect()
        let target: unknown = config.chatId === "me" ? "me" : undefined
        if (target === undefined) {
          const dialogs = await client.getDialogs({ limit: 300 })
          target = dialogs.find((d) => String(d.id) === config.chatId)?.inputEntity
          if (target === undefined && config.username) target = config.username
        }
        if (target === undefined) {
          throw new AppError(
            "telegram_failed",
            "Não achei o chat configurado. Rode `pnpm telegram` para escolher de novo.",
            502,
          )
        }
        await client.sendFile(target as Parameters<TelegramClient["sendFile"]>[0], {
          file: new tgClient.uploads.CustomFile(fileName, pdf.length, "", pdf),
          caption,
          forceDocument: true,
        })
      })(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS)
      }),
    ])
  } catch (error) {
    throw error instanceof AppError ? error : failure(error)
  } finally {
    clearTimeout(timer)
    await client.destroy().catch(() => undefined)
  }
}
