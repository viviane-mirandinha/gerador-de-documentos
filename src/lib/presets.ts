import { AppError } from "./errors"
import { normalize } from "./words"

/** Valores prontos para um código de campo: viram botões de preenchimento rápido no formulário. */
export interface Preset {
  /** Código do campo no modelo, ex.: `nome_agente` (o que fica entre `{{ }}`). */
  field: string
  values: string[]
}

/** Usado enquanto não existe o arquivo de configurações. */
export const DEFAULT_PRESETS: Preset[] = [
  { field: "nome_agente", values: ["Patrícia Costa Ferreira", "Gabriel Carneiro de Oliveira"] },
]

export const MAX_PRESETS = 200
export const MAX_VALUES = 30
export const MAX_VALUE_LENGTH = 500

/** Aceita o código colado com chaves (`{{nome_agente}}`) e tira os espaços das pontas. */
export function cleanFieldCode(code: string): string {
  return code.trim().replace(/^\{\{\s*/, "").replace(/\s*\}\}$/, "").trim()
}

/** Chave de comparação: `Nome_Agente` e `nome_agente` são o mesmo campo. */
function fieldKey(code: string): string {
  return normalize(cleanFieldCode(code))
}

function fail(message: string): never {
  throw new AppError("invalid_presets", message)
}

/**
 * Valida e limpa a lista (espaços nas pontas, valores vazios ou repetidos).
 * Lança `AppError` com mensagem pronta para a tela.
 */
export function parsePresets(input: unknown): Preset[] {
  if (!Array.isArray(input)) fail("Formato de configurações inválido.")
  if (input.length > MAX_PRESETS) fail(`No máximo ${MAX_PRESETS} campos.`)
  const seen = new Set<string>()
  return input.map((item: unknown, index) => {
    const raw = item as Partial<Record<keyof Preset, unknown>> | null
    if (!raw || typeof raw.field !== "string" || !Array.isArray(raw.values)) {
      fail("Formato de configurações inválido.")
    }
    const field = cleanFieldCode(raw.field)
    if (!field) fail(`O campo ${index + 1} está sem código.`)
    if (/[\s{}]/.test(field)) fail(`O código "${field}" não pode ter espaços nem chaves.`)
    if (/^[#/^@%&!]/.test(field)) fail(`O código "${field}" não pode começar com ${field[0]}.`)
    const key = fieldKey(field)
    if (seen.has(key)) fail(`O código "${field}" aparece mais de uma vez.`)
    seen.add(key)

    const values: string[] = []
    for (const value of raw.values) {
      if (typeof value !== "string") fail("Formato de configurações inválido.")
      const text = value.trim()
      if (!text || values.includes(text)) continue
      if (text.length > MAX_VALUE_LENGTH) {
        fail(`Um valor de "${field}" passa de ${MAX_VALUE_LENGTH} caracteres.`)
      }
      values.push(text)
    }
    if (values.length === 0) fail(`Adicione pelo menos um valor para "${field}".`)
    if (values.length > MAX_VALUES) fail(`No máximo ${MAX_VALUES} valores por campo ("${field}").`)
    return { field, values }
  })
}

/** Valores prontos para este campo do modelo (vazio se não houver). */
export function presetValues(presets: Preset[], fieldName: string): string[] {
  const key = fieldKey(fieldName)
  return presets.find((p) => fieldKey(p.field) === key)?.values ?? []
}
