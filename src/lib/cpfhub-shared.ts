// Partes da consulta de CPF (CPFHub.io) que a tela também usa (sem nada do servidor aqui).

/** Nomes de campo do modelo que recebem cada dado. Vários nomes por dado: o primeiro que existir no modelo vale. */
export interface CpfHubMapping {
  name: string[]
  /** O mesmo nome, em letras maiúsculas (`nameUpper` da API). */
  nameUpper: string[]
  birthDate: string[]
  age: string[]
  gender: string[]
}

/** Como o gênero (M/F) sai escrito no documento. */
export interface CpfHubLabels {
  male: string
  female: string
}

export const DEFAULT_MAPPING: CpfHubMapping = {
  name: ["nome_cliente"],
  nameUpper: ["nome_cliente_maiusculo"],
  birthDate: ["data_nascimento_cliente", "data_nascimento"],
  age: ["idade_cliente", "idade"],
  gender: ["sexo_cliente", "genero_cliente", "sexo", "genero"],
}
export const DEFAULT_LABELS: CpfHubLabels = { male: "Masculino", female: "Feminino" }

export const MAX_MAPPING_NAMES = 10
export const MAX_FIELD_NAME_LENGTH = 80
export const MAX_LABEL_LENGTH = 30

/** O que a consulta devolve, já pronto para preencher campos. */
export interface CpfHubData {
  /** 11 dígitos. */
  cpf: string
  name: string
  /** Nome todo em maiúsculas. */
  nameUpper: string
  gender: "M" | "F" | null
  /** DD/MM/AAAA */
  birthDate: string
  /** Anos completos hoje (Brasília). */
  age: number | null
}

/** Minúsculas, sem acento e sem separadores: `nome_cliente`, `nomeCliente` e `Nome Cliente` viram a mesma chave. */
export function fieldKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
}

/** O campo do modelo para um dado: o primeiro nome da lista que existir no modelo. */
function pick(fields: { name: string }[], names: string[]): string | undefined {
  for (const wanted of names) {
    const key = fieldKey(wanted)
    if (!key) continue
    const found = fields.find((f) => fieldKey(f.name) === key)
    if (found) return found.name
  }
  return undefined
}

/** Valores a colocar nos campos do modelo. Só entram campos que existem no modelo e dados que a consulta trouxe. */
export function applyLookup(
  fields: { name: string }[],
  data: CpfHubData,
  mapping: CpfHubMapping,
  labels: CpfHubLabels,
): Record<string, string> {
  const out: Record<string, string> = {}
  const set = (names: string[], value: string | null | undefined) => {
    const target = pick(fields, names)
    if (target && value) out[target] = value
  }
  set(mapping.name, data.name)
  set(mapping.nameUpper, data.nameUpper)
  set(mapping.birthDate, data.birthDate)
  set(mapping.age, data.age === null ? null : String(data.age))
  set(mapping.gender, data.gender === "M" ? labels.male : data.gender === "F" ? labels.female : null)
  return out
}
