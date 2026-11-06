import { inspectDateName, type AutoFill } from "./autofill"
import { hasWord } from "./words"

export type FieldType = "text" | "textarea" | "date" | "currency" | "cpf" | "cnpj"

export interface TemplateField {
  /** Nome exato usado no modelo, ex.: `nome_completo`. */
  name: string
  /** Rótulo legível, ex.: "Nome completo". */
  label: string
  type: FieldType
  /** Preenchido sozinho ao abrir o modelo (ex.: `data`, `data_por_extenso`). */
  autoFill: AutoFill | null
}

/** Minúsculas e sem acentos, só para comparar prefixos. */
function normalize(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
}

export function inferFieldType(name: string): FieldType {
  const n = normalize(name)
  if (inspectDateName(name).isDate) return "date"
  if (n.startsWith("valor")) return "currency"
  if (n.startsWith("cpf")) return "cpf"
  if (n.startsWith("cnpj")) return "cnpj"
  // `cliente_cpf`, `numero_cpf`, `cpfdocliente`: o documento pode estar em qualquer posição.
  if (hasWord(name, ["cnpj"])) return "cnpj"
  if (hasWord(name, ["cpf"])) return "cpf"
  if (n.startsWith("texto") || n.includes("endereco") || n.includes("observacao")) {
    return "textarea"
  }
  return "text"
}

/** Palavras comuns em modelos: sigla em maiúsculas e acento que o nome do campo não tem. */
const WORD_FIXES: Record<string, string> = {
  cpf: "CPF",
  cnpj: "CNPJ",
  rg: "RG",
  cep: "CEP",
  endereco: "endereço",
  observacao: "observação",
  observacoes: "observações",
  descricao: "descrição",
  numero: "número",
  razao: "razão",
  clausula: "cláusula",
  clausulas: "cláusulas",
  codigo: "código",
}

/** `nome_completo` → "Nome completo"; `dataNascimento` → "Data Nascimento". */
export function labelFor(name: string): string {
  const spaced = name
    .replace(/([a-zà-ÿ])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!spaced) return name
  const words = spaced
    .split(" ")
    .map((word) => WORD_FIXES[word.toLowerCase()] ?? word)
    .join(" ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function toField(name: string): TemplateField {
  const info = inspectDateName(name)
  return { name, label: labelFor(name), type: inferFieldType(name), autoFill: info.autoFill }
}
