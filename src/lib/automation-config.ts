import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

import {
  DEFAULT_AGENT,
  DEFAULT_AGENTS,
  DEFAULT_PROFILES,
  MAX_AGENT_LENGTH,
  MAX_AGENT_WORDS,
  MAX_AGENTS,
  MAX_FIELD_DEFAULT_LENGTH,
  MAX_FIELD_DEFAULTS,
  MAX_FIELD_NAME_LENGTH,
  MAX_KEYWORD_LENGTH,
  MAX_KEYWORDS_PER_PROFILE,
  MAX_PROFILE_NAME_LENGTH,
  MAX_PROFILES,
  type AgentDef,
  type DocumentProfile,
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

export { DEFAULT_AGENT, DEFAULT_AGENTS, DEFAULT_PROFILES, MAX_AGENT_LENGTH }
export type { AgentDef, DocumentProfile }

export interface AutomationConfig {
  /** Liga/desliga a escuta. */
  enabled: boolean
  /** O chat de onde as mensagens são lidas e para onde os documentos são enviados. */
  chat: ChatInfo | null
  /** Agentes que as mensagens podem indicar (refazem o documento com o nome deles). Vale para todos os documentos. */
  agents: AgentDef[]
  /** Os documentos automáticos: cada um com sua palavra-chave, modelo e agente padrão. */
  profiles: DocumentProfile[]
  /**
   * Pedido só com NAME e CPF (sem "nome puxado" nem nome mais completo no NOTE): busca o nome completo na apicpf.com.
   * Se não achar, usa o NAME e avisa.
   */
  lookupName: boolean
}

export const DEFAULT_CONFIG: AutomationConfig = {
  enabled: false,
  chat: null,
  agents: DEFAULT_AGENTS,
  profiles: DEFAULT_PROFILES,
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

function parseTemplate(input: unknown): string {
  const template = typeof input === "string" ? input.trim() : ""
  if (!/\.docx$/i.test(template) || template !== path.basename(template) || template.length > 150) {
    fail("Escolha um modelo .docx da pasta de modelos.")
  }
  return template
}

function parseKeywords(input: unknown, profileName: string): string[] {
  if (!Array.isArray(input)) fail(`O documento "${profileName}" precisa de uma lista de palavras-chave.`)
  if (input.length > MAX_KEYWORDS_PER_PROFILE) fail(`No máximo ${MAX_KEYWORDS_PER_PROFILE} palavras-chave por documento.`)
  const keywords: string[] = []
  for (const item of input) {
    const clean = typeof item === "string" ? squash(item) : ""
    if (!clean) continue
    if (clean.length > MAX_KEYWORD_LENGTH) fail(`A palavra-chave "${clean.slice(0, 20)}…" passa de ${MAX_KEYWORD_LENGTH} letras.`)
    if (!keywords.some((k) => same(k, clean))) keywords.push(clean)
  }
  if (keywords.length === 0) fail(`O documento "${profileName}" precisa de ao menos uma palavra-chave.`)
  return keywords
}

function parseFieldDefaults(input: unknown, profileName: string): Record<string, string> {
  if (input === undefined) return {}
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    fail(`Os valores padrão do documento "${profileName}" estão em formato inválido.`)
  }
  const entries = Object.entries(input as Record<string, unknown>)
  if (entries.length > MAX_FIELD_DEFAULTS) fail(`No máximo ${MAX_FIELD_DEFAULTS} valores padrão por documento.`)
  const defaults: Record<string, string> = {}
  for (const [key, value] of entries) {
    const name = key.trim()
    if (!name || name.length > MAX_FIELD_NAME_LENGTH) continue
    const text = typeof value === "string" ? value : ""
    if (!text) continue
    if (text.length > MAX_FIELD_DEFAULT_LENGTH) {
      fail(`O valor padrão de "${name}" em "${profileName}" passa de ${MAX_FIELD_DEFAULT_LENGTH} letras.`)
    }
    defaults[name] = text
  }
  return defaults
}

/** Sem lista na configuração (arquivo antigo), migra o formato antigo (`agent`/`template` soltos) para um perfil. */
function parseProfiles(input: unknown, legacy: Record<string, unknown>): DocumentProfile[] {
  if (input === undefined) {
    // Arquivo antigo: tinha `agent`/`template` soltos para o termo de confidencialidade. Migra para um perfil e
    // acrescenta os demais documentos de fábrica (como se já tivessem sido configurados).
    if (typeof legacy.agent === "string" || typeof legacy.template === "string") {
      const agent = typeof legacy.agent === "string" ? squash(legacy.agent) : DEFAULT_AGENT
      if (!agent) fail("O nome do agente não pode ficar vazio.")
      if (agent.length > MAX_AGENT_LENGTH) fail(`O nome do agente passa de ${MAX_AGENT_LENGTH} letras.`)
      const template = typeof legacy.template === "string" ? parseTemplate(legacy.template) : DEFAULT_PROFILES[0].template
      const migrated: DocumentProfile = { ...DEFAULT_PROFILES[0], agent, template, fieldDefaults: {} }
      return [
        migrated,
        ...DEFAULT_PROFILES.slice(1).map((p) => ({ ...p, keywords: [...p.keywords], fieldDefaults: { ...p.fieldDefaults } })),
      ]
    }
    return DEFAULT_PROFILES.map((p) => ({ ...p, keywords: [...p.keywords], fieldDefaults: { ...p.fieldDefaults } }))
  }
  if (!Array.isArray(input)) fail("A lista de documentos está em formato inválido.")
  if (input.length > MAX_PROFILES) fail(`No máximo ${MAX_PROFILES} documentos.`)
  const profiles: DocumentProfile[] = []
  for (const item of input) {
    const raw = item as Record<string, unknown> | null
    const name = raw && typeof raw.name === "string" ? squash(raw.name) : ""
    if (!name) fail("Todo documento precisa de um nome.")
    if (name.length > MAX_PROFILE_NAME_LENGTH) fail(`O nome "${name.slice(0, 20)}…" passa de ${MAX_PROFILE_NAME_LENGTH} letras.`)
    const id = raw && typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : randomUUID()
    if (profiles.some((p) => p.id === id)) fail(`O documento "${name}" está repetido.`)
    const keywords = parseKeywords(raw?.keywords, name)
    const template = parseTemplate(raw?.template)
    const agent = raw && typeof raw.agent === "string" ? squash(raw.agent) : ""
    if (!agent) fail(`O documento "${name}" precisa de um agente padrão.`)
    if (agent.length > MAX_AGENT_LENGTH) fail(`O nome do agente de "${name}" passa de ${MAX_AGENT_LENGTH} letras.`)
    const fieldDefaults = parseFieldDefaults(raw?.fieldDefaults, name)
    profiles.push({ id, name, keywords, template, agent, fieldDefaults })
  }
  if (profiles.length === 0) fail("Cadastre ao menos um documento automático.")
  return profiles
}

/** Valida e limpa a configuração vinda da tela ou do arquivo. */
export function parseAutomation(input: unknown): AutomationConfig {
  const raw = input as Record<string, unknown> | null
  if (!raw || typeof raw !== "object") fail("Formato da configuração inválido.")

  const agents = parseAgents(raw.agents)
  const profiles = parseProfiles(raw.profiles, raw)

  const chat =
    raw.chat && typeof raw.chat === "object" ? parseChat(raw.chat as Record<string, unknown>, "o chat do documento automático") : null
  const enabled = raw.enabled === true
  if (enabled && !chat) fail("Escolha o chat antes de ligar o documento automático.")

  // Arquivo antigo, sem a opção: ligada.
  const lookupName = raw.lookupName === undefined ? true : raw.lookupName === true

  return { enabled, chat, agents, profiles, lookupName }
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
