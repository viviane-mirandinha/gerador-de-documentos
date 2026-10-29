import { buildAutoDocument } from "./auto-document"
import { RequestTracker, type Ready } from "./auto-request"
import { readAutomation, writeAutomation, type AutomationConfig } from "./automation-config"
import { convertDocxToPdf } from "./converter"
import { AppError } from "./errors"
import { recordHistory } from "./history"
import {
  isListening,
  readTelegramConfig,
  sendPdfToTelegram,
  sendTextToTelegram,
  startListening,
  stopListening,
  type IncomingMessage,
} from "./telegram"
import { extractFields, renderDocx } from "./template"
import { listTemplates, readTemplate } from "./templates-dir"
import { normalize } from "./words"

// Documento automático: escuta UM chat do Telegram e, quando chega "termo"/"confidencialidade" com nome e CPF,
// gera o PDF do modelo e o envia no mesmo chat. Avisos de problema vão para as Mensagens salvas.

/** Toda mensagem de aviso começa assim, e mensagens assim nunca disparam nada (evita laço). */
export const NOTICE_PREFIX = "[Gerador]"

const RETRY_MS = 60_000
const SWEEP_MS = 10_000
/** Trava de segurança: no máximo este tanto de documentos automáticos por janela. */
const MAX_RUNS = 10
const RUNS_WINDOW_MS = 10 * 60_000
const MAX_EVENTS = 12

export type AutomationStatus = "off" | "connecting" | "listening" | "error"

export interface AutomationEvent {
  at: number
  level: "ok" | "warn" | "error"
  text: string
}

interface State {
  status: AutomationStatus
  detail?: string
  config?: AutomationConfig
  tracker?: RequestTracker
  ownId?: string
  events: AutomationEvent[]
  seen: Set<number>
  runs: number[]
  chain: Promise<unknown>
  sweepTimer?: ReturnType<typeof setInterval>
  retryTimer?: ReturnType<typeof setTimeout>
}

// No globalThis: o Next empacota o servidor em partes e o mesmo módulo pode existir em mais de uma.
const globals = globalThis as typeof globalThis & { __automation?: State }

function state(): State {
  return (globals.__automation ??= { status: "off", events: [], seen: new Set(), runs: [], chain: Promise.resolve() })
}

function log(level: AutomationEvent["level"], text: string): void {
  const st = state()
  st.events.unshift({ at: Date.now(), level, text })
  st.events.length = Math.min(st.events.length, MAX_EVENTS)
  // Só o resumo vai para o log do servidor; nunca nome nem CPF.
  console.error(`[gerador-pdf] automacao ${level}`)
}

function describe(error: unknown): string {
  return error instanceof AppError ? error.message : "Erro inesperado."
}

export function automationStatus(): { status: AutomationStatus; detail?: string; events: AutomationEvent[] } {
  const st = state()
  const reconnecting = st.status === "listening" && !isListening()
  return {
    status: st.status,
    detail: reconnecting ? "Reconectando ao Telegram…" : st.detail,
    events: st.events,
  }
}

/** Avisos particulares (problemas) vão sempre para as Mensagens salvas, nunca para o chat do cliente. */
async function notify(text: string): Promise<void> {
  try {
    const telegram = await readTelegramConfig()
    if (!telegram) return
    await sendTextToTelegram(telegram, { id: "me", title: "Mensagens salvas", kind: "saved" }, `${NOTICE_PREFIX} ${text}`)
  } catch {
    // sem como avisar: fica só no painel
  }
}

async function resolveTemplate(wanted: string): Promise<string> {
  const { templates } = await listTemplates()
  const exact = templates.find((t) => t.name.toLowerCase() === wanted.toLowerCase())
  if (exact) return exact.name
  const similar = templates.find((t) => normalize(t.name).includes("confidencialidade"))
  if (similar) return similar.name
  throw new AppError("bad_request", `O modelo "${wanted}" não está na pasta de modelos.`)
}

async function generate(config: AutomationConfig, ready: Ready): Promise<void> {
  const st = state()
  const now = Date.now()
  st.runs = st.runs.filter((t) => now - t < RUNS_WINDOW_MS)
  if (st.runs.length >= MAX_RUNS) {
    log("warn", "Limite de segurança: muitos documentos em poucos minutos. Pedido ignorado.")
    await notify(`⚠️ Limite de segurança: já foram gerados ${MAX_RUNS} documentos automáticos nos últimos 10 minutos. Um pedido foi ignorado.`)
    return
  }
  st.runs.push(now)

  try {
    const telegram = await readTelegramConfig()
    if (!telegram) throw new AppError("telegram_not_configured", "O Telegram não está configurado.", 503)
    if (!config.chat) throw new AppError("bad_request", "Nenhum chat escolhido.")
    const templateName = await resolveTemplate(config.template)
    const bytes = await readTemplate(templateName)
    const doc = buildAutoDocument(templateName, extractFields(bytes), {
      name: ready.name,
      cpf: ready.cpf,
      agent: config.agent,
    })
    const pdf = await convertDocxToPdf(renderDocx(bytes, doc.values).docx)
    const sent = await sendPdfToTelegram(telegram, config.chat, pdf, doc.fileName, doc.caption)
    await recordHistory({
      document: templateName.replace(/\.docx$/i, ""),
      client: ready.name,
      action: "telegram",
      destination: `Automático - ${config.chat.title}`,
    })
    log("ok", `Documento enviado: ${ready.name}`)
    if (sent.accessHash && sent.accessHash !== config.chat.accessHash) {
      await writeAutomation({ ...config, chat: { ...config.chat, accessHash: sent.accessHash } }).catch(() => undefined)
      state().config = { ...config, chat: { ...config.chat, accessHash: sent.accessHash } }
    }
  } catch (error) {
    log("error", `Falhou para ${ready.name}: ${describe(error)}`)
    await notify(`⚠️ Não consegui gerar o documento de ${ready.name}: ${describe(error)}`)
  }
}

function onMessage(message: IncomingMessage): void {
  const st = state()
  const { config, tracker } = st
  if (!config?.chat || !tracker) return
  if (message.hasFile || !message.text.trim() || message.text.startsWith(NOTICE_PREFIX)) return
  const watched = config.chat.id === "me" ? st.ownId : config.chat.id
  if (message.chatId !== watched) return
  if (st.seen.has(message.id)) return
  st.seen.add(message.id)
  if (st.seen.size > 500) st.seen.delete(st.seen.values().next().value as number)

  const ready = tracker.add({ id: message.id, at: Date.now(), text: message.text })
  if (ready) st.chain = st.chain.then(() => generate(config, ready)).catch(() => undefined)
}

function sweep(): void {
  const st = state()
  const failures = st.tracker?.sweep(Date.now()) ?? []
  for (const failure of failures) {
    log("warn", `Pedido não gerado: ${failure.problems.join(" ")}`)
    st.chain = st.chain
      .then(() => notify(`⚠️ Pedido de documento não gerado: ${failure.problems.join(" ")}`))
      .catch(() => undefined)
  }
}

export async function stopAutomation(): Promise<void> {
  const st = state()
  clearInterval(st.sweepTimer)
  clearTimeout(st.retryTimer)
  st.sweepTimer = undefined
  st.retryTimer = undefined
  st.tracker = undefined
  await stopListening()
  st.status = "off"
  st.detail = undefined
}

/** (Re)liga a escuta conforme a configuração salva. Chamada ao iniciar o servidor e ao salvar as configurações. */
export async function startAutomation(): Promise<void> {
  await stopAutomation()
  const st = state()
  const config = await readAutomation()
  st.config = config
  if (!config.enabled || !config.chat) return

  const telegram = await readTelegramConfig()
  if (!telegram) {
    st.status = "error"
    st.detail = "O Telegram ainda não foi configurado. Rode `pnpm telegram`."
    return
  }

  st.status = "connecting"
  st.tracker = new RequestTracker()
  try {
    st.ownId = await startListening(telegram, onMessage)
    st.status = "listening"
    st.sweepTimer = setInterval(sweep, SWEEP_MS)
    st.sweepTimer.unref()
    log("ok", `Escutando "${config.chat.title}".`)
  } catch (error) {
    st.status = "error"
    st.detail = `${describe(error)} Tentando de novo em 1 minuto.`
    st.tracker = undefined
    log("error", describe(error))
    st.retryTimer = setTimeout(() => void startAutomation(), RETRY_MS)
    st.retryTimer.unref()
  }
}
