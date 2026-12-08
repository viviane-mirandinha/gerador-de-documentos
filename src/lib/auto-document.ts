import { autoFillValue } from "./autofill"
import { AppError } from "./errors"
import { pickClientNameField, pickCpfField, buildPdfFileName } from "./filename"
import type { TemplateField } from "./fields"
import { formatCpf } from "./format"
import { hasWord } from "./words"

export interface AutoDocumentInput {
  name: string
  /** Só os 11 dígitos. */
  cpf: string
  agent: string
  now?: Date
}

export interface AutoDocument {
  values: Record<string, string>
  fileName: string
  /** `<documento> - <cliente> - <agente>`, a mensagem que acompanha o PDF. */
  caption: string
}

/**
 * Monta os valores do modelo: nome e CPF do cliente vêm da mensagem; datas e hora saem do horário de Brasília
 * agora; o agente é o configurado. Qualquer outro campo do modelo usa o valor padrão do documento (se houver),
 * ou fica vazio.
 */
export function buildAutoDocument(
  templateName: string,
  fields: TemplateField[],
  input: AutoDocumentInput,
  fieldDefaults: Record<string, string> = {},
): AutoDocument {
  const now = input.now ?? new Date()
  const agentField = fields.find((f) => f.type === "text" && hasWord(f.name, ["agente"])) ?? null
  const others = fields.filter((f) => f !== agentField)
  const nameField = pickClientNameField(others)
  const cpfField = pickCpfField(others, {})
  if (!nameField) {
    throw new AppError("bad_request", "O modelo não tem um campo para o nome do cliente (ex.: nome_cliente).")
  }
  if (!cpfField) {
    throw new AppError("bad_request", "O modelo não tem um campo para o CPF do cliente (ex.: cpf_cliente).")
  }

  const values: Record<string, string> = {}
  for (const field of fields) {
    values[field.name] = field.autoFill ? autoFillValue(field.autoFill, now) : fieldDefaults[field.name] ?? ""
  }
  values[nameField.name] = input.name
  values[cpfField.name] = formatCpf(input.cpf).text
  if (agentField) values[agentField.name] = input.agent

  const document = templateName.replace(/\.docx$/i, "").trim() || "documento"
  return {
    values,
    fileName: buildPdfFileName(templateName, fields, values, { nameField: nameField.name, cpfField: cpfField.name }),
    caption: `${document} - ${input.name} - ${input.agent}`,
  }
}
