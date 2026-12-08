import { buildAutoDocument } from "./auto-document"
import { findAgent, RequestTracker, WINDOW_MS, type Ready } from "./auto-request"
import { readAutomation, writeAutomation, type AutomationConfig, type DocumentProfile } from "./automation-config"
import { lookupCpf } from "./cpfhub"
import { convertDocxToPdf } from "./converter"
import { AppError } from "./errors"
import { formatCpf } from "./format"
import { recordHistory } from "./history"
import { notifyWindows } from "./notify"
import { protectPdf } from "./pdf-security"
import {
  deleteSentMessage,
  isListening,
  readTelegramConfig,
  sendPdfToTelegram,
  sendTextToTelegram,
  startListening,
  stopListening,
  type IncomingMessage,
} from "./telegram"
import type { ChatInfo } from "./telegram-destinations"
import { extractFields, renderDocx } from "./template"
import { listTemplates, readTemplate } from "./templates-dir"

// Documento automático: escuta UM chat do Telegram e, quando chega a palavra-chave de um dos documentos
// configurados junto com nome e CPF, gera o PDF do modelo daquele documento e o envia no mesmo chat. Se logo
// depois chegar o nome de um agente reconhecido (veja os agentes da configuração), o documento é refeito com
// esse agente e o anterior é apagado do chat. Avisos de problema vão para as Mensagens salvas.

/** Toda mensagem de aviso começa assim, e mensagens assim nunca disparam nada (evita laço). */
export const NOTICE_PREFIX = "[Gerador]"

const RETRY_MS = 60_000
const SWEEP_MS = 10_000
/** Trava de segurança: no máximo este tanto de documentos automáticos por janela. */
const MAX_RUNS = 10
const RUNS_WINDOW_MS = 10 * 60_000
const MAX_EVENTS = 12
const MAX_DOCS = 20

export type AutomationStatus = "off" | "connecting" | "listening" | "error"

export interface AutomationEvent {
  at: number
  level: "ok" | "warn" | "error"
  text: string
}

/** Um documento enviado há pouco, que ainda pode ter o agente corrigido. */
interface SentDoc {
  /** Quando o pedido foi aceito. */
  at: number
  /** Id da mensagem com o PDF no chat. */
  messageId: number
  name: string
  cpf: string
  agent: string
  chat: ChatInfo
  profileId: string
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
  docs: SentDoc[]
  chain: Promise<unknown>
  sweepTimer?: ReturnType<typeof setInterval>
  retryTimer?: ReturnType<typeof setTimeout>
}

// No globalThis: o Next empacota o servidor em partes e o mesmo módulo pode existir em mais de uma.
const globals = globalThis as typeof globalThis & { __automation?: State }

function state(): State {
  return (globals.__automation ??= {
    status: "off",
    events: [],
    seen: new Set(),
    runs: [],
    docs: [],
    chain: Promise.resolve(),
  })
}

function log(level: AutomationEvent["level"], text: string): void {
  const st = state()
  st.events.unshift({ at: Date.now(), level, text })
  st.events.length = Math.min(st.events.length, MAX_EVENTS)
  // Só o resumo vai para o log do servidor; nunca nome nem CPF.
  console.error(`[gerador-pdf] automacao ${level}`)
}

function describe(error: unknown): string {
  // Pelo nome também: o servidor empacotado pode ter mais de uma cópia da classe AppError.
  const known = error instanceof AppError || (error instanceof Error && (error.name === "AppError" || error.name === "LookupError"))
  return known ? (error as Error).message : "Erro inesperado."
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
  throw new AppError("bad_request", `O modelo "${wanted}" não está na pasta de modelos.`)
}

function findProfile(config: AutomationConfig, profileId: string): DocumentProfile {
  const profile = config.profiles.find((p) => p.id === profileId)
  if (!profile) throw new AppError("bad_request", "O documento desse pedido não está mais configurado.")
  return profile
}

/** Trava de segurança contra rajadas: devolve falso (e avisa) se já houve documentos demais. */
async function allowRun(): Promise<boolean> {
  const st = state()
  const now = Date.now()
  st.runs = st.runs.filter((t) => now - t < RUNS_WINDOW_MS)
  if (st.runs.length >= MAX_RUNS) {
    log("warn", "Limite de segurança: muitos documentos em poucos minutos. Pedido ignorado.")
    await notify(`⚠️ Limite de segurança: já foram gerados ${MAX_RUNS} documentos automáticos nos últimos 10 minutos. Um pedido foi ignorado.`)
    return false
  }
  st.runs.push(now)
  return true
}

/** Preenche o modelo e converte em PDF. */
async function produce(profile: DocumentProfile, input: { name: string; cpf: string; agent: string }) {
  const templateName = await resolveTemplate(profile.template)
  const bytes = await readTemplate(templateName)
  const doc = buildAutoDocument(templateName, extractFields(bytes), input, profile.fieldDefaults)
  // Mesma proteção dos PDFs feitos à mão: senha de dono + anotações achatadas.
  const pdf = await protectPdf(await convertDocxToPdf(renderDocx(bytes, doc.values).docx))
  return { templateName, doc, pdf }
}

/** Guarda a chave de acesso nova do chat, se o envio precisou procurá-lo. */
async function rememberAccessHash(config: AutomationConfig, accessHash: string | undefined): Promise<void> {
  if (!config.chat || !accessHash || accessHash === config.chat.accessHash) return
  const next = { ...config, chat: { ...config.chat, accessHash } }
  await writeAutomation(next).catch(() => undefined)
  state().config = next
}

/** Nome completo (ao menos nome e sobrenome, só letras) da apicpf para o CPF, ou o motivo de não ter vindo. */
async function fullNameFromApicpf(cpf: string): Promise<{ name: string; cached: boolean } | { reason: string }> {
  try {
    const { data, cached } = await lookupCpf(cpf, "apicpf")
    const name = data.name.trim().replace(/\s+/g, " ")
    if (!/^[\p{L}][\p{L}'’.\- ]*$/u.test(name)) return { reason: "A apicpf devolveu um nome com caracteres estranhos." }
    if (name.split(" ").length < 2) return { reason: "A apicpf devolveu só uma palavra, sem o nome completo." }
    return { name, cached: cached === true }
  } catch (error) {
    return { reason: describe(error) }
  }
}

async function generate(config: AutomationConfig, ready: Ready, at: number): Promise<void> {
  if (!(await allowRun())) return
  try {
    const telegram = await readTelegramConfig()
    if (!telegram) throw new AppError("telegram_not_configured", "O Telegram não está configurado.", 503)
    if (!config.chat) throw new AppError("bad_request", "Nenhum chat escolhido.")
    const profile = findProfile(config, ready.profileId)
    const agent = ready.agent ?? profile.agent
    // Só NAME e CPF (sem "nome puxado" nem nome mais completo no NOTE): confere o nome completo na apicpf.
    let name = ready.name
    let lookupFailure: string | undefined
    if (config.lookupName && (ready.nameSource === "name" || ready.nameSource === "free")) {
      const found = await fullNameFromApicpf(ready.cpf)
      if ("name" in found) {
        name = found.name
        log("ok", found.cached ? "Nome completo vindo do cache (consulta anterior na apicpf)." : "Nome completo obtido na apicpf.")
      } else {
        lookupFailure = found.reason
      }
    }
    const { templateName, doc, pdf } = await produce(profile, { name, cpf: ready.cpf, agent })
    const sent = await sendPdfToTelegram(telegram, config.chat, pdf, doc.fileName, doc.caption)
    const st = state()
    st.docs.unshift({ at, messageId: sent.messageId, name, cpf: ready.cpf, agent, chat: config.chat, profileId: profile.id })
    st.docs.length = Math.min(st.docs.length, MAX_DOCS)
    await recordHistory({
      document: templateName.replace(/\.docx$/i, ""),
      client: name,
      action: "telegram",
      destination: `Automático - ${config.chat.title}`,
    })
    log("ok", `Documento enviado: ${name}`)
    void notifyWindows("Documento automático enviado", `${name} · ${agent}`)
    if (lookupFailure) {
      // O documento já saiu com o NAME: avisa o motivo e pede a conferência à mão.
      log("warn", `Nome não confirmado na apicpf: ${lookupFailure}`)
      void notifyWindows("Nome não encontrado na APICPF", `${name}: ${lookupFailure} Busque o nome manualmente.`)
      await notify(
        `⚠️ Não consegui o nome completo de ${name} na apicpf (CPF ${formatCpf(ready.cpf).text}): ${lookupFailure} O documento saiu com o nome do NAME. Busque o nome manualmente e confira o documento.`,
      )
    }
    await rememberAccessHash(config, sent.accessHash)
  } catch (error) {
    log("error", `Falhou para ${ready.name}: ${describe(error)}`)
    await notify(`⚠️ Não consegui gerar o documento de ${ready.name}: ${describe(error)}`)
  }
}

/**
 * Chegou o nome de um agente reconhecido: se há um documento recente (até 1 minuto) com outro agente, refaz o
 * documento do mesmo cliente com este agente, apaga o anterior do chat e só então envia o novo. Devolve se a mensagem foi usada.
 */
async function correctAgent(config: AutomationConfig, agent: string, arrivedAt: number): Promise<boolean> {
  const doc = state().docs.find((d) => d.agent !== agent && arrivedAt - d.at <= WINDOW_MS && arrivedAt >= d.at)
  if (!doc || !config.chat) return false
  if (!(await allowRun())) return true
  try {
    const telegram = await readTelegramConfig()
    if (!telegram) throw new AppError("telegram_not_configured", "O Telegram não está configurado.", 503)
    const profile = findProfile(config, doc.profileId)
    const { templateName, doc: built, pdf } = await produce(profile, { name: doc.name, cpf: doc.cpf, agent })
    // O PDF novo já está pronto. O errado sai do chat ANTES de o novo ser enviado: melhor o chat ficar sem
    // documento do que com o documento errado.
    try {
      await deleteSentMessage(telegram, doc.chat, doc.messageId)
    } catch (error) {
      log("warn", `Não consegui apagar o documento anterior: ${describe(error)}`)
      await notify(`⚠️ Não consegui apagar do chat o documento de ${doc.name} com o agente errado (${describe(error)}) Apague-o à mão; o documento corrigido será enviado em seguida.`)
    }
    const sent = await sendPdfToTelegram(telegram, doc.chat, pdf, built.fileName, built.caption)
    doc.messageId = sent.messageId
    doc.agent = agent
    await recordHistory({
      document: templateName.replace(/\.docx$/i, ""),
      client: doc.name,
      action: "telegram",
      destination: `Automático - ${doc.chat.title} (agente corrigido)`,
    })
    log("ok", `Agente corrigido para ${agent}: ${doc.name}`)
    void notifyWindows("Documento automático corrigido", `${doc.name} · ${agent}`)
    await rememberAccessHash(config, sent.accessHash)
  } catch (error) {
    log("error", `Não consegui corrigir o agente de ${doc.name}: ${describe(error)}`)
    await notify(`⚠️ Não consegui corrigir o agente do documento de ${doc.name}: ${describe(error)} Confira o chat: o documento anterior pode ter sido apagado.`)
  }
  return true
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

  const arrivedAt = Date.now()
  const ready = tracker.add({ id: message.id, at: arrivedAt, text: message.text })
  if (ready) {
    st.chain = st.chain.then(() => generate(config, ready, arrivedAt)).catch(() => undefined)
    return
  }
  // Nome de agente chegando depois de um documento já enviado: roda depois do que estiver em andamento.
  const agent = findAgent(message.text, config.agents)
  if (agent) {
    st.chain = st.chain
      .then(async () => {
        if (await correctAgent(config, agent, arrivedAt)) tracker.markUsed(message.id)
      })
      .catch(() => undefined)
  }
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
  const now = Date.now()
  st.docs = st.docs.filter((d) => now - d.at <= WINDOW_MS * 5)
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
  st.tracker = new RequestTracker(WINDOW_MS, config.profiles, config.agents)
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
