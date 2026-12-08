import type { TemplateField } from "./fields"

// Lembranças guardadas no navegador (localStorage): favoritos, modelos recentes, último cliente e rascunhos.
// Tudo opcional: se o armazenamento estiver bloqueado ou cheio, o programa funciona igual, só sem lembrar.

const PREFIX = "gerador:"
const MAX_RECENTS = 8
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(PREFIX + key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    // bloqueado ou cheio: segue sem lembrar
  }
}

function remove(key: string): void {
  try {
    window.localStorage.removeItem(PREFIX + key)
  } catch {
    // idem
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []
}

// --- favoritos e recentes -----------------------------------------------------

export function getFavorites(): string[] {
  return stringList(read<unknown>("favoritos", []))
}

/** Liga/desliga o favorito e devolve a lista nova. */
export function toggleFavorite(name: string): string[] {
  const current = getFavorites()
  const next = current.includes(name) ? current.filter((n) => n !== name) : [...current, name]
  write("favoritos", next)
  return next
}

export function getRecents(): string[] {
  return stringList(read<unknown>("recentes", []))
}

/** Põe o modelo no topo dos usados recentemente. */
export function pushRecent(name: string): string[] {
  const next = [name, ...getRecents().filter((n) => n !== name)].slice(0, MAX_RECENTS)
  write("recentes", next)
  return next
}

export type TemplateGroup = "favoritos" | "recentes" | "outros"

/** Favoritos primeiro, depois os recentes (mais novo antes), depois o resto na ordem original. */
export function groupTemplates<T extends { name: string }>(
  templates: T[],
  favorites: string[],
  recents: string[],
): { group: TemplateGroup; items: T[] }[] {
  const byName = new Map(templates.map((t) => [t.name, t]))
  const fav = favorites.map((n) => byName.get(n)).filter((t): t is T => t !== undefined)
  const rec = recents
    .filter((n) => !favorites.includes(n))
    .map((n) => byName.get(n))
    .filter((t): t is T => t !== undefined)
    .slice(0, 5)
  const used = new Set([...fav, ...rec].map((t) => t.name))
  const rest = templates.filter((t) => !used.has(t.name))
  return [
    { group: "favoritos" as const, items: fav },
    { group: "recentes" as const, items: rec },
    { group: "outros" as const, items: rest },
  ].filter((g) => g.items.length > 0)
}

// --- rasterização -----------------------------------------------------------------

/** A escolha feita na tela de revisão: entregar o PDF como imagem, sem texto selecionável. */
export function getRasterizeChoice(): boolean {
  return read<unknown>("rasterizar", false) === true
}

/** Guarda a escolha para os próximos documentos (marque uma vez, vale para todos). */
export function saveRasterizeChoice(enabled: boolean): void {
  write("rasterizar", enabled)
}

// --- último cliente -------------------------------------------------------------

export interface LastClient {
  label: string
  values: Record<string, string>
}

/** Só dados da pessoa: nome, documentos e endereço. Datas, valores e textos do documento ficam de fora. */
export function isClientField(field: TemplateField): boolean {
  if (field.autoFill) return false
  if (field.type === "text" || field.type === "cpf" || field.type === "cnpj") return true
  return field.type === "textarea" && /endereco/i.test(field.name.normalize("NFD").replace(/[̀-ͯ]/g, ""))
}

export function pickClientValues(fields: TemplateField[], values: Record<string, string>): Record<string, string> {
  const picked: Record<string, string> = {}
  for (const field of fields) {
    const value = (values[field.name] ?? "").trim()
    if (isClientField(field) && value) picked[field.name] = value
  }
  return picked
}

export const MAX_CLIENTS = 20

/** Quem é o cliente: o CPF/CNPJ (só dígitos), senão o nome. Mesmo cliente em outro modelo = mesma entrada. */
export function clientKey(client: LastClient): string {
  for (const value of Object.values(client.values)) {
    const digits = value.replace(/\D/g, "")
    if (digits.length === 11 || digits.length === 14) return `doc:${digits}`
  }
  return `nome:${client.label.trim().toLocaleLowerCase("pt-BR")}`
}

/** O CPF/CNPJ do cliente, como foi digitado (para mostrar na lista). */
export function clientDocument(client: LastClient): string | undefined {
  return Object.values(client.values).find((v) => [11, 14].includes(v.replace(/\D/g, "").length))
}

/** Põe o cliente no topo da lista (sem repetir) e limita a 10. Dados do mesmo cliente se somam entre modelos. */
export function upsertClient(list: LastClient[], client: LastClient, max = MAX_CLIENTS): LastClient[] {
  if (Object.keys(client.values).length === 0) return list
  const key = clientKey(client)
  const previous = list.find((c) => clientKey(c) === key)
  const merged: LastClient = {
    label: client.label || previous?.label || "",
    values: { ...previous?.values, ...client.values },
  }
  return [merged, ...list.filter((c) => clientKey(c) !== key)].slice(0, max)
}

function cleanClient(data: unknown): LastClient | null {
  const item = data as Partial<LastClient> | null
  if (!item || typeof item.label !== "string" || typeof item.values !== "object" || item.values === null) return null
  const values: Record<string, string> = {}
  for (const [key, value] of Object.entries(item.values)) if (typeof value === "string") values[key] = value
  return Object.keys(values).length > 0 ? { label: item.label, values } : null
}

/** Os últimos clientes, do mais recente para o mais antigo. Aproveita o "último cliente" da versão anterior. */
export function getClients(): LastClient[] {
  const list = read<unknown>("clientes", null)
  if (Array.isArray(list)) {
    return list.map(cleanClient).filter((c): c is LastClient => c !== null).slice(0, MAX_CLIENTS)
  }
  const old = cleanClient(read<unknown>("ultimo-cliente", null))
  return old ? [old] : []
}

/** Registra o cliente usado e devolve a lista nova. */
export function saveClient(client: LastClient): LastClient[] {
  const next = upsertClient(getClients(), client)
  write("clientes", next)
  return next
}

export function forgetClient(client: LastClient): LastClient[] {
  const key = clientKey(client)
  const next = getClients().filter((c) => clientKey(c) !== key)
  write("clientes", next)
  return next
}

/** Campos do modelo atual que o último cliente consegue preencher. */
export function applicableClientValues(fields: TemplateField[], client: LastClient): Record<string, string> {
  const result: Record<string, string> = {}
  for (const field of fields) {
    if (isClientField(field) && client.values[field.name]) result[field.name] = client.values[field.name]
  }
  return result
}

// --- rascunho -------------------------------------------------------------------

export interface Draft {
  values: Record<string, string>
  savedAt: number
}

/** Há algo digitado pelo usuário (ignora o que o programa preenche sozinho, como a data)? */
export function draftValues(fields: TemplateField[], values: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const field of fields) {
    const value = values[field.name] ?? ""
    if (!field.autoFill && value.trim() !== "") result[field.name] = value
  }
  return result
}

export function getDraft(key: string, now = Date.now()): Draft | null {
  const data = read<Partial<Draft> | null>(`rascunho:${key}`, null)
  if (!data || typeof data.savedAt !== "number" || typeof data.values !== "object" || data.values === null) return null
  if (now - data.savedAt > DRAFT_TTL_MS) {
    remove(`rascunho:${key}`)
    return null
  }
  const values: Record<string, string> = {}
  for (const [k, v] of Object.entries(data.values)) if (typeof v === "string") values[k] = v
  return Object.keys(values).length > 0 ? { values, savedAt: data.savedAt } : null
}

/** Guarda o rascunho; sem nada digitado, apaga o que havia. */
export function saveDraft(key: string, values: Record<string, string>, now = Date.now()): void {
  if (Object.keys(values).length === 0) remove(`rascunho:${key}`)
  else write(`rascunho:${key}`, { values, savedAt: now })
}

export function clearDraft(key: string): void {
  remove(`rascunho:${key}`)
}

/** "há 5 min", "há 2 h", "há 3 dias". */
export function timeAgo(savedAt: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - savedAt) / 60_000))
  if (minutes < 1) return "agora há pouco"
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `há ${hours} h`
  const days = Math.round(hours / 24)
  return `há ${days} ${days === 1 ? "dia" : "dias"}`
}
