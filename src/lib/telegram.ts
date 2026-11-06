import { readFile } from "node:fs/promises"
import path from "node:path"
// Tudo vem do índice do pacote: importar subcaminhos carrega o GramJS em duas cópias e quebra o instanceof.
import { Api, client as tgClient, helpers, sessions, TelegramClient, utils } from "telegram"

import { AppError } from "./errors"
import type { ChatInfo, ChatKind } from "./telegram-destinations"

/** Limite da legenda de um documento no Telegram. */
export const MAX_CAPTION = 1024
const TIMEOUT_MS = 90_000
/** Pedidos de espera do Telegram até este tempo o GramJS aguarda sozinho e refaz o envio; acima, vira erro. */
const FLOOD_SLEEP_SECONDS = 45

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
  const result = classify(message)
  result.detail = message.slice(0, 120) || undefined
  return result
}

function classify(message: string): AppError {
  // Só o código do Telegram vai para o log, nunca o conteúdo.
  console.error("[gerador-pdf] telegram", message.slice(0, 60))
  const flood = /FLOOD_WAIT_(\d+)/.exec(message)
  if (flood) {
    const seconds = Number(flood[1])
    const wait = seconds >= 90 ? `${Math.ceil(seconds / 60)} min` : `${seconds} s`
    return new AppError("telegram_failed", `O Telegram pediu para esperar ${wait} antes de tentar de novo.`, 429)
  }
  if (/MESSAGE_DELETE_FORBIDDEN|MESSAGE_ID_INVALID/.test(message)) {
    return new AppError("telegram_failed", "Não consegui apagar a mensagem (talvez já tenha sido apagada).", 502)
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
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|network|Not connected/i.test(message)) {
    return new AppError(
      "telegram_failed",
      "Sem conexão com o Telegram. Confira a internet, VPN ou firewall deste computador.",
      502,
    )
  }
  return new AppError("telegram_failed", "Não consegui falar com o Telegram. Tente de novo.", 502)
}

// Uma conexão por vez: evita sessões abertas em paralelo e rajadas que o Telegram limita.
// O estado fica no globalThis porque o Next empacota o servidor em partes e o mesmo módulo pode existir em mais de uma.
interface Shared {
  client: TelegramClient
  session: string
  ownId: string
  handler: (update: unknown) => void
}
const globals = globalThis as typeof globalThis & { __tgQueue?: Promise<unknown>; __tgShared?: Shared }

/**
 * Abre a conexão da sessão, roda `job` e fecha (com limite de tempo).
 * Com a escuta do documento automático ligada, usa a conexão permanente dela: duas conexões da mesma sessão
 * ao mesmo tempo fazem o Telegram derrubar o login.
 */
function withClient<T>(config: TelegramConfig, job: (client: TelegramClient) => Promise<T>): Promise<T> {
  const run = (globals.__tgQueue ?? Promise.resolve()).then(async () => {
    const live = globals.__tgShared?.session === config.session ? globals.__tgShared : undefined
    const client =
      live?.client ??
      new TelegramClient(new sessions.StringSession(config.session), config.apiId, config.apiHash, {
        connectionRetries: 2,
        floodSleepThreshold: FLOOD_SLEEP_SECONDS,
      })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        (async () => {
          if (!live || !client.connected) await client.connect()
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
      if (!live) await client.destroy().catch(() => undefined)
    }
  })
  globals.__tgQueue = run.catch(() => undefined)
  return run
}

// --- escuta de mensagens (documento automático) ---------------------------------

export interface IncomingMessage {
  /** Id do chat no formato do Telegram ("me" não é usado aqui: as Mensagens salvas chegam com o id do próprio usuário). */
  chatId: string
  id: number
  text: string
  /** Enviada por você (e não recebida). */
  out: boolean
  /** Traz documento ou foto (as mensagens que este app envia são assim e não devem disparar nada). */
  hasFile: boolean
}

function toIncoming(update: unknown): IncomingMessage | null {
  const u = update as {
    className?: string
    message?: unknown
    id?: number
    userId?: unknown
    chatId?: unknown
    out?: boolean
  } | null
  switch (u?.className) {
    case "UpdateNewMessage":
    case "UpdateNewChannelMessage": {
      const m = u.message as {
        className?: string
        id: number
        message?: string
        out?: boolean
        peerId?: Parameters<typeof utils.getPeerId>[0]
        media?: { className?: string } | null
      }
      if (m?.className !== "Message" || !m.peerId) return null
      const media = m.media?.className
      return {
        chatId: String(utils.getPeerId(m.peerId)),
        id: m.id,
        text: m.message ?? "",
        out: m.out === true,
        hasFile: media === "MessageMediaDocument" || media === "MessageMediaPhoto",
      }
    }
    case "UpdateShortMessage":
      return { chatId: String(u.userId), id: Number(u.id), text: String((u as { message?: string }).message ?? ""), out: u.out === true, hasFile: false }
    case "UpdateShortChatMessage":
      return { chatId: `-${String(u.chatId)}`, id: Number(u.id), text: String((u as { message?: string }).message ?? ""), out: u.out === true, hasFile: false }
    default:
      return null
  }
}

/**
 * Abre a conexão permanente e passa cada mensagem de texto recebida ou enviada para `onMessage`.
 * Devolve o id do próprio usuário (para reconhecer as Mensagens salvas).
 */
export async function startListening(config: TelegramConfig, onMessage: (message: IncomingMessage) => void): Promise<string> {
  await stopListening()
  const client = new TelegramClient(new sessions.StringSession(config.session), config.apiId, config.apiHash, {
    connectionRetries: 5,
    floodSleepThreshold: FLOOD_SLEEP_SECONDS,
  })
  try {
    await client.connect()
    // Confirma o login e faz o Telegram começar a entregar as mensagens novas.
    const me = (await client.getMe()) as unknown as { id?: unknown }
    const ownId = String(me.id)
    const handler = (update: unknown) => {
      const message = toIncoming(update)
      if (message) onMessage(message)
    }
    client.addEventHandler(handler)
    globals.__tgShared = { client, session: config.session, ownId, handler }
    return ownId
  } catch (error) {
    await client.destroy().catch(() => undefined)
    throw error instanceof AppError ? error : failure(error)
  }
}

export async function stopListening(): Promise<void> {
  const shared = globals.__tgShared
  globals.__tgShared = undefined
  if (!shared) return
  // Espera o que estiver em andamento (ex.: um envio) antes de fechar.
  await (globals.__tgQueue ?? Promise.resolve()).catch(() => undefined)
  await shared.client.destroy().catch(() => undefined)
}

/** A conexão permanente está de pé? */
export function isListening(): boolean {
  return globals.__tgShared?.client.connected === true
}

/** Manda uma mensagem de texto para o chat (usado nos avisos do documento automático). */
export function sendTextToTelegram(config: TelegramConfig, chat: ChatInfo, message: string): Promise<SentMessage> {
  return withClient(config, async (client) => {
    const { result, accessHash } = await onChat(client, chat, (target) => client.sendMessage(target, { message }))
    return { messageId: result.id, accessHash }
  })
}

interface DialogLike {
  id?: unknown
  title?: string
  name?: string
  isUser?: boolean
  isGroup?: boolean
  entity?: { username?: string | null } | null
  inputEntity?: unknown
}

/** Chave de acesso de um InputPeer (pessoas e canais têm; grupos comuns e "eu" não). */
function hashOf(input: unknown): string | undefined {
  const hash = (input as { accessHash?: unknown } | null | undefined)?.accessHash
  return hash === undefined || hash === null ? undefined : String(hash)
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
        accessHash: hashOf(d.inputEntity),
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
      accessHash?: unknown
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
      accessHash: entity.accessHash === undefined ? undefined : String(entity.accessHash),
    }
  })
}


type Target = Parameters<TelegramClient["sendFile"]>[0]

/** Erros de "esse endereço de chat não vale": o Telegram os devolve antes de criar a mensagem. */
const STALE_PEER = /PEER_ID_INVALID|CHANNEL_INVALID|CHANNEL_PRIVATE|USER_ID_INVALID|CHAT_ID_INVALID|ACCESS_HASH/

/** Monta o endereço do chat só com o que está guardado (sem consultar a lista de conversas). */
function directPeer(chat: ChatInfo): Target | undefined {
  if (chat.id === "me") return "me"
  const [realId, peerClass] = utils.resolveId(helpers.returnBigInt(chat.id))
  if (peerClass === Api.PeerChat) return new Api.InputPeerChat({ chatId: realId })
  if (!chat.accessHash) return undefined
  const accessHash = helpers.returnBigInt(chat.accessHash)
  if (peerClass === Api.PeerChannel) return new Api.InputPeerChannel({ channelId: realId, accessHash })
  return new Api.InputPeerUser({ userId: realId, accessHash })
}

/** Plano B: acha o chat nas conversas recentes (ou pelo @usuário). */
async function searchTarget(client: TelegramClient, chat: ChatInfo): Promise<{ target: Target; accessHash?: string }> {
  const dialogs = await client.getDialogs({ limit: 300 })
  const found = dialogs.find((d) => String(d.id) === chat.id)?.inputEntity
  if (found !== undefined) return { target: found as Target, accessHash: hashOf(found) }
  if (chat.username) return { target: chat.username }
  throw new AppError(
    "telegram_failed",
    `Não achei o chat "${chat.title}". Em Configurações, escolha o destino de novo.`,
    404,
  )
}

/**
 * Roda `action` no chat: direto, com a chave guardada. Se ela não existir ou o Telegram a recusar,
 * procura o chat nas conversas e devolve a chave nova (`accessHash`) para ser guardada.
 */
async function onChat<T>(
  client: TelegramClient,
  chat: ChatInfo,
  action: (target: Target) => Promise<T>,
): Promise<{ result: T; accessHash?: string }> {
  const direct = directPeer(chat)
  if (direct !== undefined) {
    try {
      return { result: await action(direct) }
    } catch (error) {
      const message = String((error as { errorMessage?: string })?.errorMessage ?? (error as Error)?.message ?? "")
      if (!STALE_PEER.test(message)) throw error
    }
  }
  const found = await searchTarget(client, chat)
  return { result: await action(found.target), accessHash: found.accessHash }
}

export interface SentMessage {
  messageId: number
  /** Chave nova do chat, quando o envio precisou procurá-lo (para guardar no destino). */
  accessHash?: string
}

/** Mensagens que este app enviou há pouco: só elas podem ser desfeitas. */
const UNDO_WINDOW_MS = 60 * 60 * 1000
const recentlySent = ((globalThis as { __tgSent?: Map<string, number> }).__tgSent ??= new Map<string, number>())

function sentKey(chatId: string, messageId: number): string {
  return `${chatId}:${messageId}`
}

function remember(chatId: string, messageId: number): void {
  const now = Date.now()
  for (const [key, at] of recentlySent) if (now - at > UNDO_WINDOW_MS) recentlySent.delete(key)
  recentlySent.set(sentKey(chatId, messageId), now)
}

/** Envia o PDF como documento, com a legenda, numa única mensagem do usuário para o chat escolhido. */
export function sendPdfToTelegram(
  config: TelegramConfig,
  chat: ChatInfo,
  pdf: Buffer,
  fileName: string,
  caption: string,
): Promise<SentMessage> {
  if (caption.length > MAX_CAPTION) {
    return Promise.reject(
      new AppError("bad_request", `A mensagem passa de ${MAX_CAPTION} caracteres (limite do Telegram para legendas).`),
    )
  }
  return withClient(config, async (client) => {
    const { result, accessHash } = await onChat(client, chat, (target) =>
      client.sendFile(target, {
        file: new tgClient.uploads.CustomFile(fileName, pdf.length, "", pdf),
        caption,
        forceDocument: true,
      }),
    )
    remember(chat.id, result.id)
    return { messageId: result.id, accessHash }
  })
}

/** Manda uma mensagem curta de teste, para conferir se o botão chega no chat certo. */
export function sendTestToTelegram(config: TelegramConfig, chat: ChatInfo, label?: string): Promise<SentMessage> {
  const name = label?.trim() ? ` "${label.trim()}"` : ""
  return withClient(config, async (client) => {
    const { result, accessHash } = await onChat(client, chat, (target) =>
      client.sendMessage(target, { message: `✅ Teste do Gerador de PDF${name}. Pode apagar esta mensagem.` }),
    )
    remember(chat.id, result.id)
    return { messageId: result.id, accessHash }
  })
}

/** Apaga (para todos) uma mensagem que este app enviou há menos de uma hora. */
export function deleteSentMessage(config: TelegramConfig, chat: ChatInfo, messageId: number): Promise<void> {
  if (!recentlySent.has(sentKey(chat.id, messageId))) {
    return Promise.reject(
      new AppError("bad_request", "Só dá para desfazer envios feitos há menos de uma hora por este app.", 403),
    )
  }
  return withClient(config, async (client) => {
    await onChat(client, chat, (target) => client.deleteMessages(target, [messageId], { revoke: true }))
    recentlySent.delete(sentKey(chat.id, messageId))
  })
}

/** Conecta com a sessão guardada e pergunta quem é o usuário: prova que o login ainda vale. */
export function checkTelegram(config: TelegramConfig): Promise<{ name: string; username?: string }> {
  return withClient(config, async (client) => {
    const me = (await client.getMe()) as unknown as { firstName?: string; lastName?: string; username?: string }
    const name = [me.firstName, me.lastName].filter(Boolean).join(" ") || "(sem nome)"
    return { name, username: me.username || undefined }
  })
}
