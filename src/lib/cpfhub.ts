import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

import { isValidCpf } from "./auto-request"
import { brasiliaDate } from "./brasilia"
import {
  DEFAULT_LABELS,
  DEFAULT_MAPPING,
  MAX_FIELD_NAME_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_MAPPING_NAMES,
  type CpfHubData,
  type CpfHubLabels,
  type CpfHubMapping,
} from "./cpfhub-shared"
import { AppError } from "./errors"
import { toProperName } from "./name-case"

// Consulta de CPF: primeiro na apicpf.com (GET /api/consulta) e, só se o usuário pedir, na CPFHub.io (GET /cpf/{cpf}).
// As duas devolvem nome, gênero e data de nascimento. As chaves ficam só no servidor (config/cpfhub.json) e nunca
// voltam para a tela.

export type CpfProvider = "apicpf" | "cpfhub"

const PROVIDERS: Record<CpfProvider, { baseUrl: string; keyHeader: string; label: string }> = {
  apicpf: { baseUrl: "https://apicpf.com", keyHeader: "X-API-KEY", label: "apicpf.com" },
  cpfhub: { baseUrl: "https://api.cpfhub.io", keyHeader: "x-api-key", label: "CPFHub.io" },
}
const TIMEOUT_MS = 10_000
const CACHE_MS = 10 * 60_000
const MAX_CACHE = 50
/** Consulta bem-sucedida na apicpf fica guardada em disco por 30 dias: o mesmo CPF não é puxado (nem cobrado) de novo. */
const STORE_MS = 30 * 24 * 60 * 60_000
const MAX_STORED = 5000
const MAX_KEY_LENGTH = 200

export function cpfhubFile(): string {
  return (
    process.env.CPFHUB_FILE?.trim() || path.join(/*turbopackIgnore: true*/ process.cwd(), "config", "cpfhub.json")
  )
}

/** Arquivo dos CPFs já consultados: `cache-cpf.json` ao lado da configuração, ou CPF_CACHE_FILE. */
export function cpfCacheFile(): string {
  return process.env.CPF_CACHE_FILE?.trim() || path.join(path.dirname(cpfhubFile()), "cache-cpf.json")
}

export interface CpfHubConfig {
  /** Chave da CPFHub.io. */
  apiKey: string
  /** Chave da apicpf.com. */
  apicpfKey: string
  mapping: CpfHubMapping
  labels: CpfHubLabels
}

/** O que a tela recebe: nunca a chave inteira. */
export interface CpfHubPublic {
  hasKey: boolean
  /** Últimos 4 caracteres da chave, para reconhecê-la. */
  keyHint: string
  hasApicpfKey: boolean
  apicpfKeyHint: string
  mapping: CpfHubMapping
  labels: CpfHubLabels
}

function fail(message: string): never {
  throw new AppError("invalid_cpfhub", message)
}

function cleanNames(input: unknown, label: string): string[] {
  if (!Array.isArray(input)) fail(`A lista de campos de "${label}" está em formato inválido.`)
  const names: string[] = []
  for (const item of input as unknown[]) {
    const name = typeof item === "string" ? item.trim().replace(/\s+/g, "") : ""
    if (!name) continue
    if (!/^[\p{L}\d_.\-]+$/u.test(name)) fail(`"${name.slice(0, 20)}" não parece um nome de campo (use letras, números e _).`)
    if (name.length > MAX_FIELD_NAME_LENGTH) fail(`O campo "${name.slice(0, 20)}…" é grande demais.`)
    if (!names.includes(name)) names.push(name)
  }
  if (names.length > MAX_MAPPING_NAMES) fail(`No máximo ${MAX_MAPPING_NAMES} campos para "${label}".`)
  return names
}

function cleanLabel(input: unknown, fallback: string): string {
  if (input === undefined) return fallback
  const text = typeof input === "string" ? input.trim().replace(/\s+/g, " ") : ""
  if (!text) fail("O texto de gênero não pode ficar vazio.")
  if (text.length > MAX_LABEL_LENGTH) fail(`O texto de gênero passa de ${MAX_LABEL_LENGTH} letras.`)
  return text
}

/** Valida e limpa a configuração (da tela ou do arquivo). Partes que faltam ficam com o padrão. */
export function parseCpfHub(input: unknown): CpfHubConfig {
  const raw = input as Record<string, unknown> | null
  if (!raw || typeof raw !== "object") fail("Formato da configuração inválido.")
  const apiKey = typeof raw.apiKey === "string" ? raw.apiKey.trim() : ""
  const apicpfKey = typeof raw.apicpfKey === "string" ? raw.apicpfKey.trim() : ""
  for (const key of [apiKey, apicpfKey]) {
    if (key.length > MAX_KEY_LENGTH || /\s/.test(key)) fail("A chave da API não parece válida (sem espaços).")
  }
  const map = (raw.mapping ?? {}) as Record<string, unknown>
  const lab = (raw.labels ?? {}) as Record<string, unknown>
  const mapping: CpfHubMapping = {
    name: map.name === undefined ? DEFAULT_MAPPING.name : cleanNames(map.name, "nome"),
    nameUpper:
      map.nameUpper === undefined ? DEFAULT_MAPPING.nameUpper : cleanNames(map.nameUpper, "nome em maiúsculas"),
    birthDate: map.birthDate === undefined ? DEFAULT_MAPPING.birthDate : cleanNames(map.birthDate, "data de nascimento"),
    age: map.age === undefined ? DEFAULT_MAPPING.age : cleanNames(map.age, "idade"),
    gender: map.gender === undefined ? DEFAULT_MAPPING.gender : cleanNames(map.gender, "gênero"),
  }
  return {
    apiKey,
    apicpfKey,
    mapping,
    labels: { male: cleanLabel(lab.male, DEFAULT_LABELS.male), female: cleanLabel(lab.female, DEFAULT_LABELS.female) },
  }
}

export async function readCpfHub(): Promise<CpfHubConfig> {
  try {
    return parseCpfHub(JSON.parse(await readFile(/*turbopackIgnore: true*/ cpfhubFile(), "utf8")))
  } catch {
    return parseCpfHub({})
  }
}

export function publicView(config: CpfHubConfig): CpfHubPublic {
  return {
    hasKey: config.apiKey !== "",
    keyHint: config.apiKey.slice(-4),
    hasApicpfKey: config.apicpfKey !== "",
    apicpfKeyHint: config.apicpfKey.slice(-4),
    mapping: config.mapping,
    labels: config.labels,
  }
}

/**
 * Grava a configuração. Chave vazia mantém a que já estava salva; `clearKey` / `clearApicpfKey` apagam a chave da
 * CPFHub / da apicpf.
 */
export async function writeCpfHub(input: unknown): Promise<CpfHubConfig> {
  const body = input as Record<string, unknown> | null
  if (!body || typeof body !== "object") fail("Formato da configuração inválido.")
  const parsed = parseCpfHub(body)
  const current = await readCpfHub()
  const config: CpfHubConfig = {
    ...parsed,
    apiKey: body.clearKey === true ? "" : parsed.apiKey || current.apiKey,
    apicpfKey: body.clearApicpfKey === true ? "" : parsed.apicpfKey || current.apicpfKey,
  }
  const file = cpfhubFile()
  await mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(/*turbopackIgnore: true*/ temp, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 })
  await rename(/*turbopackIgnore: true*/ temp, file)
  cache.clear()
  return config
}

// --- consulta -----------------------------------------------------------------------

/** Anos completos em `now` (Brasília) para uma data DD/MM/AAAA; null se a data não for válida. */
export function ageFrom(birthDate: string, now = new Date()): number | null {
  const born = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(birthDate)
  const today = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(brasiliaDate(now))
  if (!born || !today) return null
  const [bd, bm, by] = [Number(born[1]), Number(born[2]), Number(born[3])]
  const [td, tm, ty] = [Number(today[1]), Number(today[2]), Number(today[3])]
  if (bm < 1 || bm > 12 || bd < 1 || bd > 31) return null
  const age = ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0)
  return age >= 0 && age < 150 ? age : null
}

/**
 * Erro da consulta. `fallback` diz que o problema foi do serviço (não do CPF digitado): a tela pode então oferecer
 * a outra fonte, mas só quando o usuário clicar.
 */
export class LookupError extends AppError {
  readonly fallback: boolean

  constructor(message: string, status: number, fallback: boolean) {
    super("cpf_lookup", message, status)
    this.name = "LookupError"
    this.fallback = fallback
  }
}

interface ApiResult {
  status: number
  body: unknown
  retryAfter: number
  credits?: number
}

/** `message` (apicpf) ou `error` em texto ou objeto (CPFHub). */
function errorMessage(body: unknown): string | undefined {
  const obj = body as { error?: unknown; message?: unknown } | null
  if (typeof obj?.message === "string") return obj.message
  if (typeof obj?.error === "string") return obj.error
  const message = (obj?.error as { message?: unknown } | null)?.message
  return typeof message === "string" ? message : undefined
}

async function call(provider: CpfProvider, apiKey: string, route: string): Promise<ApiResult> {
  const { baseUrl, keyHeader } = PROVIDERS[provider]
  let last: ApiResult | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1)))
    let response: Response
    try {
      response = await fetch(`${baseUrl}${route}`, {
        headers: { [keyHeader]: apiKey },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      })
    } catch {
      throw new LookupError(`Não consegui falar com a ${PROVIDERS[provider].label} (sem internet ou demorou demais).`, 502, true)
    }
    const isJson = response.headers.get("content-type")?.includes("application/json")
    const body = isJson ? await response.json().catch(() => null) : null
    const credits = response.headers.get("x-credits-remaining")
    last = {
      status: response.status,
      body,
      retryAfter: Number(response.headers.get("retry-after")) || 0,
      credits: credits !== null && credits.trim() !== "" && Number.isFinite(Number(credits)) ? Number(credits) : undefined,
    }
    // Só falha passageira se repete (500/502/503 não cobram crédito).
    if (![500, 502, 503].includes(response.status)) break
  }
  return last as ApiResult
}

function requireKey(config: CpfHubConfig, provider: CpfProvider): string {
  const key = provider === "apicpf" ? config.apicpfKey : config.apiKey
  if (!key) {
    throw new LookupError(`Falta a chave da API da ${PROVIDERS[provider].label}. Coloque-a em Configurações.`, 400, true)
  }
  return key
}

/** Mensagem em português para os erros de serviço (chave, créditos, limite, falha). */
function serviceError(provider: CpfProvider, { status, body, retryAfter }: ApiResult): LookupError {
  const label = PROVIDERS[provider].label
  const detail = errorMessage(body)
  switch (status) {
    case 401:
      return new LookupError(`A ${label} não aceitou a chave da API${detail ? ` (${detail})` : ""}. Confira em Configurações.`, 502, true)
    case 402:
      return new LookupError(`A ${label} está sem créditos para esta consulta.`, 502, true)
    case 403:
      return new LookupError(`A ${label} recusou a consulta${detail ? `: ${detail}` : ""}. Confira a chave, os créditos e a conta no site deles.`, 502, true)
    case 429:
      return new LookupError(`A ${label} limitou as consultas${retryAfter ? `. Espere ${retryAfter} segundos` : ""}${detail ? ` (${detail})` : ""}.`, 429, true)
    default:
      return new LookupError(`A ${label} não conseguiu responder agora (erro ${status}).`, 502, true)
  }
}

// --- cache em disco (apicpf, 30 dias) -------------------------------------------------

type StoredData = Omit<CpfHubData, "age">
type Stored = Record<string, { at: number; data: StoredData }>

function validEntry(cpf: string, entry: unknown): entry is Stored[string] {
  const e = entry as Stored[string] | null
  const d = e?.data
  return (
    /^\d{11}$/.test(cpf) &&
    typeof e?.at === "number" &&
    d?.cpf === cpf &&
    typeof d.name === "string" &&
    typeof d.nameUpper === "string" &&
    typeof d.birthDate === "string" &&
    (d.gender === "M" || d.gender === "F" || d.gender === null)
  )
}

/** Lê o arquivo; ausente, ilegível ou com lixo vira "nada guardado" (nunca derruba a consulta). */
async function readStore(): Promise<Stored> {
  try {
    const raw = JSON.parse(await readFile(/*turbopackIgnore: true*/ cpfCacheFile(), "utf8")) as Record<string, unknown>
    const out: Stored = {}
    for (const [cpf, entry] of Object.entries(raw)) if (validEntry(cpf, entry)) out[cpf] = entry
    return out
  } catch {
    return {}
  }
}

async function writeStore(store: Stored): Promise<void> {
  const file = cpfCacheFile()
  await mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(/*turbopackIgnore: true*/ temp, JSON.stringify(store), { encoding: "utf8", mode: 0o600 })
  await rename(/*turbopackIgnore: true*/ temp, file)
}

// Gravações uma de cada vez: duas consultas ao mesmo tempo não pisam no arquivo uma da outra.
let storeChain: Promise<unknown> = Promise.resolve()

function saveToStore(data: CpfHubData, now: Date): Promise<unknown> {
  storeChain = storeChain
    .then(async () => {
      const store = await readStore()
      const stored: StoredData = { cpf: data.cpf, name: data.name, nameUpper: data.nameUpper, gender: data.gender, birthDate: data.birthDate }
      store[data.cpf] = { at: now.getTime(), data: stored }
      // Limpa o vencido e, se passar do limite, os mais antigos.
      const alive = Object.entries(store)
        .filter(([, entry]) => now.getTime() - entry.at < STORE_MS)
        .sort((a, b) => b[1].at - a[1].at)
        .slice(0, MAX_STORED)
      await writeStore(Object.fromEntries(alive))
    })
    .catch(() => undefined) // sem como gravar: a consulta já deu certo, só não fica guardada
  return storeChain
}

/** Quantos CPFs estão guardados (vencidos não contam). */
export async function storedCount(now = new Date()): Promise<number> {
  return Object.values(await readStore()).filter((entry) => now.getTime() - entry.at < STORE_MS).length
}

/** Esquece todos os CPFs guardados. */
export async function clearStored(): Promise<void> {
  storeChain = storeChain.then(() => writeStore({})).catch(() => undefined)
  await storeChain
}

/** Só da CPFHub (gasta crédito): fica na memória por 10 minutos. */
const cache = new Map<string, { at: number; data: CpfHubData }>()

/** "1985-07-15" → "15/07/1985"; já em DD/MM/AAAA fica como está; outra coisa vira vazio. */
function brDate(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim() : ""
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`
  return /^\d{2}\/\d{2}\/\d{4}$/.test(text) ? text : ""
}

function build(cpf: string, fields: { name: unknown; nameUpper?: unknown; gender: unknown; birthDate: unknown }, now: Date): CpfHubData {
  const name = typeof fields.name === "string" ? fields.name.trim().replace(/\s+/g, " ") : ""
  if (!name) throw new LookupError("A resposta veio sem o nome. Tente de novo.", 502, true)
  const upper = typeof fields.nameUpper === "string" ? fields.nameUpper.trim().replace(/\s+/g, " ") : ""
  const birthDate = brDate(fields.birthDate)
  return {
    cpf,
    name: toProperName(name) ?? name,
    nameUpper: upper || name.toLocaleUpperCase("pt-BR"),
    gender: fields.gender === "M" || fields.gender === "F" ? fields.gender : null,
    birthDate,
    age: ageFrom(birthDate, now),
  }
}

export interface LookupResult {
  data: CpfHubData
  provider: CpfProvider
  /** Créditos que restam (a apicpf informa em toda resposta). */
  credits?: number
  /** Veio do cache (de uma consulta anterior), sem falar com a API. */
  cached?: boolean
}

/**
 * Consulta o CPF na fonte escolhida: "apicpf" (a primeira) ou "cpfhub" (só quando o usuário pede). A CPFHub gasta
 * 1 crédito por CPF achado. Consulta bem-sucedida na apicpf fica guardada em disco por 30 dias (a da CPFHub, 10
 * minutos na memória): repetir o CPF não puxa nem cobra de novo. Falha (CPF não achado etc.) nunca é guardada.
 */
export async function lookupCpf(rawCpf: string, provider: CpfProvider = "apicpf", now = new Date()): Promise<LookupResult> {
  const cpf = rawCpf.replace(/\D/g, "")
  if (cpf.length !== 11) throw new AppError("cpf_lookup", "Digite o CPF completo (11 dígitos) antes de buscar.")
  if (!isValidCpf(cpf)) throw new AppError("cpf_lookup", "Esse CPF é inválido (os dígitos verificadores não conferem).")

  // 1º o cache em disco (consulta bem-sucedida na apicpf há menos de 30 dias), depois o da memória (CPFHub).
  const stored = (await readStore())[cpf]
  if (stored && now.getTime() - stored.at >= 0 && now.getTime() - stored.at < STORE_MS) {
    return { data: { ...stored.data, age: ageFrom(stored.data.birthDate, now) }, provider: "apicpf", cached: true }
  }
  const hit = cache.get(cpf)
  if (hit && now.getTime() - hit.at < CACHE_MS) {
    return { data: { ...hit.data, age: ageFrom(hit.data.birthDate, now) }, provider, cached: true }
  }

  const apiKey = requireKey(await readCpfHub(), provider)
  const label = PROVIDERS[provider].label
  const result = await call(provider, apiKey, provider === "apicpf" ? `/api/consulta?cpf=${cpf}` : `/cpf/${cpf}`)
  if (result.status === 404) {
    throw new LookupError(`A ${label} não achou esse CPF.${provider === "cpfhub" ? " Nenhum crédito foi gasto." : ""}`, 404, true)
  }
  if (result.status === 400 || result.status === 422) {
    throw new AppError("cpf_lookup", `A ${label} não aceitou esse CPF. Confira os números.`)
  }
  if (result.status !== 200) throw serviceError(provider, result)

  const body = result.body as { data?: Record<string, unknown> } | null
  const data = body?.data ?? {}
  const found =
    provider === "apicpf"
      ? build(cpf, { name: data.nome, gender: data.genero, birthDate: data.data_nascimento }, now)
      : build(cpf, { name: data.name, nameUpper: data.nameUpper, gender: data.gender, birthDate: data.birthDate }, now)
  if (provider === "apicpf") {
    await saveToStore(found, now)
  } else {
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value as string)
    cache.set(cpf, { at: now.getTime(), data: found })
  }
  return { data: found, provider, credits: result.credits }
}

export interface CpfHubQuota {
  plan: string
  remainingCredits: number
  usedCredits: number
}

/** Confere a chave da CPFHub e mostra o saldo (GET /quota não gasta crédito). */
export async function readQuota(): Promise<CpfHubQuota> {
  const apiKey = requireKey(await readCpfHub(), "cpfhub")
  const result = await call("cpfhub", apiKey, "/quota")
  if (result.status !== 200) throw serviceError("cpfhub", result)
  const data = (result.body as { data?: Record<string, unknown> } | null)?.data
  return {
    plan: typeof data?.plan === "string" ? data.plan : "desconhecido",
    remainingCredits: Number(data?.remainingCredits ?? 0),
    usedCredits: Number(data?.usedCredits ?? 0),
  }
}
