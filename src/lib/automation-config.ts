import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

import { DEFAULT_AGENT, DEFAULT_TEMPLATE, MAX_AGENT_LENGTH } from "./automation-shared"
import { AppError } from "./errors"
import { parseChat, type ChatInfo } from "./telegram-destinations"

/** Configuração do documento automático: `config/automacao-telegram.json` ou AUTOMATION_FILE. */
export function automationFile(): string {
  return (
    process.env.AUTOMATION_FILE?.trim() ||
    path.join(/*turbopackIgnore: true*/ process.cwd(), "config", "automacao-telegram.json")
  )
}

export { DEFAULT_AGENT, DEFAULT_TEMPLATE, MAX_AGENT_LENGTH }

export interface AutomationConfig {
  /** Liga/desliga a escuta. */
  enabled: boolean
  /** O chat de onde as mensagens são lidas e para onde o documento é enviado. */
  chat: ChatInfo | null
  /** Nome do agente que sai no documento e na mensagem. */
  agent: string
  /** Modelo (.docx da pasta de modelos) usado nos pedidos. */
  template: string
}

export const DEFAULT_CONFIG: AutomationConfig = {
  enabled: false,
  chat: null,
  agent: DEFAULT_AGENT,
  template: DEFAULT_TEMPLATE,
}

function fail(message: string): never {
  throw new AppError("invalid_automation", message)
}

/** Valida e limpa a configuração vinda da tela ou do arquivo. */
export function parseAutomation(input: unknown): AutomationConfig {
  const raw = input as Record<string, unknown> | null
  if (!raw || typeof raw !== "object") fail("Formato da configuração inválido.")

  const agent = typeof raw.agent === "string" ? raw.agent.trim().replace(/\s+/g, " ") : DEFAULT_AGENT
  if (!agent) fail("O nome do agente não pode ficar vazio.")
  if (agent.length > MAX_AGENT_LENGTH) fail(`O nome do agente passa de ${MAX_AGENT_LENGTH} letras.`)

  const template = typeof raw.template === "string" ? raw.template.trim() : DEFAULT_TEMPLATE
  if (!/\.docx$/i.test(template) || template !== path.basename(template) || template.length > 150) {
    fail("Escolha um modelo .docx da pasta de modelos.")
  }

  const chat =
    raw.chat && typeof raw.chat === "object" ? parseChat(raw.chat as Record<string, unknown>, "o chat do documento automático") : null
  const enabled = raw.enabled === true
  if (enabled && !chat) fail("Escolha o chat antes de ligar o documento automático.")

  return { enabled, chat, agent, template }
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
