import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

import {
  DEFAULT_AGENT,
  DEFAULT_AGENTS,
  DEFAULT_TEMPLATE,
  MAX_AGENT_LENGTH,
  MAX_AGENT_WORDS,
  MAX_AGENTS,
  type AgentDef,
} from "./automation-shared"
import { AppError } from "./errors"
import { parseChat, type ChatInfo } from "./telegram-destinations"

/** Configuração do documento automático: `config/automacao-telegram.json` ou AUTOMATION_FILE. */
export function automationFile(): string {
  return (
    process.env.AUTOMATION_FILE?.trim() ||
    path.join(/*turbopackIgnore: true*/ process.cwd(), "config", "automacao-telegram.json")
  )
}

export { DEFAULT_AGENT, DEFAULT_AGENTS, DEFAULT_TEMPLATE, MAX_AGENT_LENGTH }
export type { AgentDef }

export interface AutomationConfig {
  /** Liga/desliga a escuta. */
  enabled: boolean
  /** O chat de onde as mensagens são lidas e para onde o documento é enviado. */
  chat: ChatInfo | null
  /** Nome padrão do agente: sai no documento enquanto nenhum outro agente é indicado nas mensagens. */
  agent: string
  /** Outros agentes que as mensagens podem indicar (refazem o documento com o nome deles). */
  agents: AgentDef[]
  /** Modelo (.docx da pasta de modelos) usado nos pedidos. */
  template: string
  /**
   * Pedido só com NAME e CPF (sem "nome puxado" nem nome mais completo no NOTE): busca o nome completo na apicpf.com.
   * Se não achar, usa o NAME e avisa.
   */
  lookupName: boolean
}

export const DEFAULT_CONFIG: AutomationConfig = {
  enabled: false,
  chat: null,
  agent: DEFAULT_AGENT,
  agents: DEFAULT_AGENTS,
  template: DEFAULT_TEMPLATE,
  lookupName: true,
}

function fail(message: string): never {
  throw new AppError("invalid_automation", message)
}

const squash = (text: string) => text.trim().replace(/\s+/g, " ")
const same = (a: string, b: string) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }) === 0

/** Sem lista na configuração (arquivo antigo), vale a lista de fábrica; uma lista vazia é respeitada. */
function parseAgents(input: unknown): AgentDef[] {
  if (input === undefined) return DEFAULT_AGENTS.map((a) => ({ ...a, words: [...a.words] }))
  if (!Array.isArray(input)) fail("A lista de agentes está em formato inválido.")
  if (input.length > MAX_AGENTS) fail(`No máximo ${MAX_AGENTS} agentes.`)
  const agents: AgentDef[] = []
  for (const item of input) {
    const raw = item as Record<string, unknown> | null
    const name = raw && typeof raw.name === "string" ? squash(raw.name) : ""
    if (!name) fail("Todo agente da lista precisa de um nome.")
    if (name.length > MAX_AGENT_LENGTH) fail(`O nome "${name.slice(0, 20)}…" passa de ${MAX_AGENT_LENGTH} letras.`)
    if (agents.some((a) => same(a.name, name))) fail(`O agente "${name}" está repetido.`)
    const list = raw && Array.isArray(raw.words) ? raw.words : []
    const words: string[] = []
    for (const word of list) {
      const clean = typeof word === "string" ? squash(word) : ""
      if (!clean) continue
      if (clean.length > MAX_AGENT_LENGTH) fail(`A palavra "${clean.slice(0, 20)}…" passa de ${MAX_AGENT_LENGTH} letras.`)
      if (!words.some((w) => same(w, clean))) words.push(clean)
    }
    if (words.length > MAX_AGENT_WORDS) fail(`No máximo ${MAX_AGENT_WORDS} palavras por agente.`)
    agents.push({ name, words })
  }
  return agents
}

/** Valida e limpa a configuração vinda da tela ou do arquivo. */
export function parseAutomation(input: unknown): AutomationConfig {
  const raw = input as Record<string, unknown> | null
  if (!raw || typeof raw !== "object") fail("Formato da configuração inválido.")

  const agent = typeof raw.agent === "string" ? raw.agent.trim().replace(/\s+/g, " ") : DEFAULT_AGENT
  if (!agent) fail("O nome do agente não pode ficar vazio.")
  if (agent.length > MAX_AGENT_LENGTH) fail(`O nome do agente passa de ${MAX_AGENT_LENGTH} letras.`)

  const agents = parseAgents(raw.agents)

  const template = typeof raw.template === "string" ? raw.template.trim() : DEFAULT_TEMPLATE
  if (!/\.docx$/i.test(template) || template !== path.basename(template) || template.length > 150) {
    fail("Escolha um modelo .docx da pasta de modelos.")
  }

  const chat =
    raw.chat && typeof raw.chat === "object" ? parseChat(raw.chat as Record<string, unknown>, "o chat do documento automático") : null
  const enabled = raw.enabled === true
  if (enabled && !chat) fail("Escolha o chat antes de ligar o documento automático.")

  // Arquivo antigo, sem a opção: ligada.
  const lookupName = raw.lookupName === undefined ? true : raw.lookupName === true

  return { enabled, chat, agent, agents, template, lookupName }
}

export async function readAutomation(): Promise<AutomationConfig> {
  try {
    return parseAutomation(JSON.parse(await readFile(/*turbopackIgnore: true*/ automationFile(), "utf8")))
  } catch {
    // sem arquivo, ilegível ou inválido: desligado
    return { ...DEFAULT_CONFIG }
  }
}

/** Valida e grava (arquivo temporário + renomear, para nunca ficar pela metade). */
export async function writeAutomation(input: unknown): Promise<AutomationConfig> {
  const config = parseAutomation(input)
  const file = automationFile()
  await mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(/*turbopackIgnore: true*/ temp, `${JSON.stringify(config, null, 2)}\n`, "utf8")
  await rename(/*turbopackIgnore: true*/ temp, file)
  return config
}
