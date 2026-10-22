import { readFile } from "node:fs/promises"
import path from "node:path"
// Tudo vem do índice do pacote: importar subcaminhos carrega o GramJS em duas cópias e quebra o instanceof.
import { client as tgClient, sessions, TelegramClient, utils } from "telegram"

import { AppError } from "./errors"
import type { ChatInfo, ChatKind } from "./telegram-destinations"

/** Limite da legenda de um documento no Telegram. */
export const MAX_CAPTION = 1024
const TIMEOUT_MS = 90_000

export interface TelegramConfig {
  apiId: number
  apiHash: string
  /** Sessão do usuário (StringSession): equivale a estar logado na conta. Nunca sai do servidor. */
  session: string
  /** Só em instalações antigas, que tinham um chat único. Hoje os chats ficam em `telegram-store`. */
  chatId?: string
  chatTitle?: string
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
      data.apiHash &&
      data.session
    ) {
      return {
        apiId: data.apiId,
        apiHash: data.apiHash,
        session: data.session,
        chatId: typeof data.chatId === "string" ? data.chatId : undefined,
        chatTitle: typeof data.chatTitle === "string" ? data.chatTitle : undefined,
        username: typeof data.username === "string" ? data.username : undefined,
      }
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
    return new AppError("telegram_failed", `O Telegram pediu para esperar ${flood[1]} s antes de tentar de novo.`, 429)
  }
  if (/AUTH_KEY|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED/.test(message)) {
    return new AppError("telegram_failed", "A sessão do Telegram expirou. Rode `pnpm telegram` para entrar de novo.", 502)
  }
  if (/CHAT_WRITE_FORBIDDEN|USER_BANNED_IN_CHANNEL|CHAT_RESTRICTED/.test(message)) {
    return new AppError("telegram_failed", "Sua conta não pode escrever nesse chat.", 502)
  }
  if (/USERNAME_NOT_OCCUPIED|USERNAME_INVALID|No user has|Cannot find any entity/i.test(message)) {
    return new AppError("telegram_failed", "Não encontrei esse @usuário no Telegram.", 404)
  }
  if (message === "timeout") {
    return new AppError("telegram_failed", "O Telegram demorou demais para responder. Tente de novo.", 504)
  }
  return new AppError("telegram_failed", "Não consegui falar com o Telegram. Tente de novo.", 502)
}

// Uma conexão por vez: evita sessões abertas em paralelo e rajadas que o Telegram limita.
let queue: Promise<unknown> = Promise.resolve()

/** Abre a conexão da sessão, roda `job` e fecha (com limite de tempo). */
function withClient<T>(config: TelegramConfig, job: (client: TelegramClient) => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const client = new TelegramClient(new sessions.StringSession(config.session), config.apiId, config.apiHash, {
      connectionRetries: 2,
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        (async () => {
          await client.connect()
          return await job(client)
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS)
        }),
      ])
    } catch (error) {
      throw error instanceof AppError ? error : failure(error)
    } finally {
      clearTimeout(timer)
      await client.destroy().catch(() => undefined)
    }
  })
  queue = run.catch(() => undefined)
  return run
}

interface DialogLike {
  id?: unknown
  title?: string
  name?: string
  isUser?: boolean
  isGroup?: boolean
  entity?: { username?: string | null } | null
}

function dialogKind(d: DialogLike): ChatKind {
  if (d.isUser) return "user"
  if (d.isGroup) return "group"
  return "channel"
}

/** Chats recentes da conta, para o usuário escolher o destino pelo nome. */
export function listChats(config: TelegramConfig): Promise<ChatInfo[]> {
  return withClient(config, async (client) => {
    const dialogs = (await client.getDialogs({ limit: 300 })) as unknown as DialogLike[]
    const chats: ChatInfo[] = [{ id: "me", title: "Mensagens salvas", kind: "saved" }]
    for (const d of dialogs) {
      if (d.id === undefined || d.id === null) continue
      chats.push({
        id: String(d.id),
        title: d.title || d.name || "(sem nome)",
        kind: dialogKind(d),
        username: d.entity?.username || undefined,
      })
    }
    return chats
  })
}

/** Tira o @usuário de `@nome`, `nome`, `t.me/nome` ou `https://t.me/nome`. Convites privados não valem. */
export function parseUsername(query: string): string {
  const text = query.trim()
  if (/t\.me\/(\+|joinchat\/)/i.test(text)) {
    throw new AppError(
      "bad_request",
      "Links de convite privados não identificam o chat. Escolha o chat na lista ou use o @usuário.",
    )
  }
  const match = /^(?:https?:\/\/)?(?:t\.me\/)?@?([A-Za-z][A-Za-z0-9_]{3,31})\/?$/i.exec(text)
  if (!match) {
    throw new AppError("bad_request", "Digite um @usuário ou link t.me válido, como @nomedogrupo.")
  }
  return match[1]
}

/** Acha um chat público pelo @usuário (ou link t.me). */
export function resolveChat(config: TelegramConfig, query: string): Promise<ChatInfo> {
  const username = parseUsername(query)
  return withClient(config, async (client) => {
    const entity = (await client.getEntity(username)) as unknown as {
      className?: string
      megagroup?: boolean
      title?: string
      firstName?: string
      lastName?: string
      username?: string
    }
    const kind: ChatKind =
      entity.className === "User" ? "user" : entity.className === "Channel" && !entity.megagroup ? "channel" : "group"
    const title =
      entity.title || [entity.firstName, entity.lastName].filter(Boolean).join(" ") || `@${username}`
    return {
      id: String(utils.getPeerId(entity as Parameters<typeof utils.getPeerId>[0])),
      title,
      kind,
      username: entity.username || username,
    }
  })
}

/** Envia o PDF como documento, com a legenda, numa única mensagem do usuário para o chat escolhido. */
export function sendPdfToTelegram(
  config: TelegramConfig,
  chat: ChatInfo,
  pdf: Buffer,
  fileName: string,
  caption: string,
): Promise<void> {
  if (caption.length > MAX_CAPTION) {
    return Promise.reject(
      new AppError("bad_request", `A mensagem passa de ${MAX_CAPTION} caracteres (limite do Telegram para legendas).`),
    )
  }
  return withClient(config, async (client) => {
    let target: unknown = chat.id === "me" ? "me" : undefined
    if (target === undefined) {
      const dialogs = await client.getDialogs({ limit: 300 })
      target = dialogs.find((d) => String(d.id) === chat.id)?.inputEntity
      if (target === undefined && chat.username) target = chat.username
    }
    if (target === undefined) {
      throw new AppError(
        "telegram_failed",
        `Não achei o chat "${chat.title}". Em Configurações, escolha o destino de novo.`,
        404,
      )
    }
    await client.sendFile(target as Parameters<TelegramClient["sendFile"]>[0], {
      file: new tgClient.uploads.CustomFile(fileName, pdf.length, "", pdf),
      caption,
      forceDocument: true,
    })
  })
}
