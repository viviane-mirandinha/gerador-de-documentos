import type { TemplateField } from "./fields"
import { formatCpf } from "./format"
import { hasWord } from "./words"

/** Minúsculas, sem acento, só letras/números separados por `-`. */
export function slugify(text: string, max = 80): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "")
}

// --- qual campo é o nome do cliente / o CPF do cliente ----------------------

/** Quem é a "pessoa principal" do documento. */
const ROLES = [
  "cliente",
  "contratante",
  "comprador",
  "locatario",
  "devedor",
  "paciente",
  "titular",
  "requerente",
  "outorgante",
  "tomador",
  "solicitante",
  "aluno",
  "associado",
  "segurado",
  "pessoa",
  "usuario",
  "interessado",
  "consumidor",
  "hospede",
  "proprietario",
  "autor",
]
/** Palavras que indicam que o campo é de OUTRA coisa/pessoa. */
const NOT_CLIENT = [
  "empresa",
  "razao",
  "social",
  "fantasia",
  "pai",
  "mae",
  "conjuge",
  "testemunha",
  "vendedor",
  "locador",
  "contratada",
  "advogado",
  "representante",
  "responsavel",
  "avalista",
  "fiador",
  "banco",
  "rua",
  "cidade",
  "arquivo",
  "modelo",
  "titulo",
  "cargo",
  "profissao",
  "empregador",
  "socio",
  "filho",
  "filha",
  "escritorio",
  "loja",
]
/** Para estas, só vale a palavra inteira (como substring dariam falso positivo). */
const NOME_WORDS = ["nome", "nm"]
const COMPLETO = ["completo"]

function score(name: string): number {
  let total = 0
  if (hasWord(name, NOME_WORDS)) total += 2
  if (hasWord(name, COMPLETO)) total += 1
  if (hasWord(name, ROLES)) total += 3
  if (hasWord(name, NOT_CLIENT)) total -= 5
  return total
}

function best(candidates: TemplateField[], minScore: number): TemplateField | null {
  let winner: TemplateField | null = null
  let top = minScore - 1
  for (const field of candidates) {
    const s = score(field.name)
    if (s > top) {
      top = s
      winner = field // empate: fica o primeiro do documento
    }
  }
  return winner
}

/** Campo que provavelmente guarda o nome do cliente (ou null). */
export function pickClientNameField(fields: TemplateField[]): TemplateField | null {
  const text = fields.filter((f) => f.type === "text")
  return best(text, 2)
}

/**
 * Campo do CPF do cliente: entre os campos de CPF, o de maior afinidade com "cliente".
 * Sem campo de CPF pelo nome, procura um campo cujo VALOR digitado seja um CPF (11 dígitos).
 */
export function pickCpfField(
  fields: TemplateField[],
  values: Record<string, string> = {},
): TemplateField | null {
  const cpfs = fields.filter((f) => f.type === "cpf")
  if (cpfs.length > 0) return best(cpfs, 0) ?? cpfs[0]

  const looksLikeCpf = (f: TemplateField) => {
    const v = (values[f.name] ?? "").trim()
    return f.type === "text" && /^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/.test(v) && formatCpf(v).valid
  }
  const byValue = fields.filter(looksLikeCpf)
  return best(byValue, 0) ?? byValue[0] ?? null
}

/** Escolha manual: `undefined` = automático, `null` = não usar nenhum campo. */
export interface FileNamePicks {
  nameField?: string | null
  cpfField?: string | null
}

export function resolvePicks(
  fields: TemplateField[],
  values: Record<string, string>,
  picks: FileNamePicks = {},
): { client: TemplateField | null; cpf: TemplateField | null } {
  const byName = (name: string | null | undefined, auto: () => TemplateField | null) => {
    if (name === undefined) return auto()
    if (name === null) return null
    return fields.find((f) => f.name === name) ?? auto()
  }
  return {
    client: byName(picks.nameField, () => pickClientNameField(fields)),
    cpf: byName(picks.cpfField, () => pickCpfField(fields, values)),
  }
}

/**
 * `<documento>-<cliente>-<cpf>.pdf`, ex.: `cliente-do-mes-marcos-souza-costa-12312312312.pdf`.
 * Partes que faltam (campo não encontrado ou vazio) são omitidas.
 */
export function buildPdfFileName(
  templateName: string,
  fields: TemplateField[],
  values: Record<string, string>,
  picks: FileNamePicks = {},
): string {
  const document = slugify(templateName.replace(/\.docx$/i, ""), 60) || "documento"
  const { client, cpf } = resolvePicks(fields, values, picks)
  const clientPart = client ? slugify(values[client.name] ?? "", 60) : ""
  const cpfPart = cpf ? (values[cpf.name] ?? "").replace(/\D/g, "").slice(0, 14) : ""
  return `${[document, clientPart, cpfPart].filter(Boolean).join("-")}.pdf`
}

/** Campo do nome do agente (`nome_agente`); a variante em maiúsculas (`nome_agente_maiusculo`) só vale se for a única. */
export function pickAgentField(fields: TemplateField[]): TemplateField | null {
  const agents = fields.filter((f) => f.type === "text" && hasWord(f.name, ["agente"]))
  return agents.find((f) => !hasWord(f.name, ["maiusculo", "maiuscula"])) ?? agents[0] ?? null
}

/**
 * Texto para o Telegram: `<nome do documento> - <nome do cliente> - <nome do agente>`.
 * Cliente e agente são omitidos se faltarem; o agente vai sempre que o modelo tiver o campo preenchido.
 */
export function buildTelegramText(
  templateName: string,
  fields: TemplateField[],
  values: Record<string, string>,
  picks: FileNamePicks = {},
): string {
  const document = templateName.replace(/\.docx$/i, "").trim() || "documento"
  const { client } = resolvePicks(fields, values, picks)
  const clean = (text: string | undefined) => (text ?? "").trim().replace(/\s+/g, " ")
  const name = client ? clean(values[client.name]) : ""
  const agentField = pickAgentField(fields)
  const agent = agentField ? clean(values[agentField.name]) : ""
  return [document, name, agent].filter(Boolean).join(" - ")
}
