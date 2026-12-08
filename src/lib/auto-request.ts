import { DEFAULT_AGENTS, DEFAULT_PROFILES, type AgentDef, type DocumentProfile } from "./automation-shared"
import { restoreAccents } from "./name-accents"
import { toProperName } from "./name-case"

// Leitura dos pedidos automáticos: acha a palavra-chave de um dos documentos configurados e os dados do
// cliente (nome e CPF) nas mensagens de um chat. Tudo por regras fixas: nada é "interpretado", e nada é inventado.

/** A palavra-chave e os dados podem estar em mensagens separadas, com até 1 minuto de diferença. */
export const WINDOW_MS = 60_000

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
}

const escapeRegExpChars = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Uma palavra-chave (pode ter mais de uma palavra, ex.: "ficha financeira") como texto inteiro, em qualquer lugar. */
function keywordPattern(keyword: string): RegExp {
  const words = fold(keyword).trim().split(/\s+/).filter(Boolean).map(escapeRegExpChars)
  return new RegExp(`(^|[^a-z0-9])${words.join("\\s+")}(?![a-z0-9])`)
}

/** Se alguma das palavras-chave do documento aparece no texto. */
export function hasKeywordFor(profile: DocumentProfile, text: string): boolean {
  const folded = fold(text)
  return profile.keywords.some((keyword) => keywordPattern(keyword).test(folded))
}

/** O primeiro documento (entre os configurados) cuja palavra-chave aparece no texto. */
export function matchProfile(text: string, profiles: DocumentProfile[]): DocumentProfile | undefined {
  return profiles.find((profile) => hasKeywordFor(profile, text))
}

/** Usado nos testes e por quem só quer saber se há alguma palavra-chave conhecida (perfis de fábrica). */
export function hasKeyword(text: string, profiles: DocumentProfile[] = DEFAULT_PROFILES): boolean {
  return matchProfile(text, profiles) !== undefined
}

/** CPF com 11 dígitos e dígitos verificadores corretos. */
export function isValidCpf(digits: string): boolean {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false
  const check = (n: number) => {
    let sum = 0
    for (let i = 0; i < n; i++) sum += Number(digits[i]) * (n + 1 - i)
    const rest = sum % 11
    return rest < 2 ? 0 : 11 - rest
  }
  return check(9) === Number(digits[9]) && check(10) === Number(digits[10])
}

// --- uma mensagem ---------------------------------------------------------------

/**
 * Agentes reconhecidos (configuráveis na tela). O nome completo, sozinho numa linha, muda o "nome do agente" do
 * documento; qualquer outro nome escrito numa linha é ignorado.
 */
export const KNOWN_AGENTS = DEFAULT_AGENTS.map((agent) => agent.name)

/** Conectivos de nome ("de", "da"...): não contam na comparação com parte do nome do agente. */
const NAME_LINKS = new Set(["de", "da", "do", "das", "dos", "e"])

/** Palavras do nome (sem acento/caixa/conectivos): "Gabriel Carneiro de Oliveira" → gabriel, carneiro, oliveira. */
function nameWords(text: string): string[] {
  return fold(text)
    .split(/[^\p{L}'’]+/u)
    .filter((w) => w && !NAME_LINKS.has(w))
}

/** Nome do cliente nas mensagens: o primeiro nome e todas as palavras do nome (para não confundir com o agente). */
export interface ClientName {
  first?: string
  words: Set<string>
}

/**
 * Se a linha é só o nome de um agente reconhecido (sem acento/maiúscula), devolve o nome certo. Vale também
 * com "Agente" na frente: "Agente Patrícia costa ferreira", "Agente: Alice Aquino Zanin".
 * Vale ainda parte do nome, começando pelo primeiro nome ("Gabriel Carneiro", "Gabriel"), desde que só um agente
 * combine e a linha não seja o nome do cliente.
 */
export function knownAgentLine(
  line: string,
  agents: AgentDef[] = DEFAULT_AGENTS,
  client?: ClientName,
): string | undefined {
  const text = fold(line.replace(/\s+/g, " ").trim().replace(/[.,;:!]+$/, "")).replace(
    /^(?:agente|agent)(?:\s*[:\-–]\s*|\s+)/,
    "",
  )
  const exact = agents.find((agent) => fold(agent.name.replace(/\s+/g, " ").trim()) === text)?.name
  if (exact) return exact
  // Parte do nome: só letras (sem números nem outros sinais), primeiro nome igual e o resto do nome do agente.
  if (!/^[\p{L}'’ ]+$/u.test(text)) return undefined
  const words = nameWords(text)
  if (words.length === 0) return undefined
  if (client && words.every((w) => client.words.has(w))) return undefined
  const matches = agents.filter((agent) => {
    const own = nameWords(agent.name)
    return own[0] === words[0] && words.every((w) => own.includes(w))
  })
  return matches.length === 1 ? matches[0].name : undefined
}

/**
 * Palavras que, em qualquer lugar de uma linha (inteiras, sem ligar para caixa nem acento), também escolhem o
 * agente. Não valem no valor de NAME (o nome do cliente); no de NOTE, veja `agentInLine`.
 */
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

function aliasesOf(agents: AgentDef[]) {
  return agents.flatMap((agent) =>
    agent.words
      .map((word) => fold(word.replace(/\s+/g, " ").trim()))
      .filter(Boolean)
      .map((word) => ({
        word,
        agent: agent.name,
        pattern: new RegExp(`(^|[^a-z0-9])${escapeRegExp(word)}(?![a-z0-9])`),
      })),
  )
}

/** Rótulo sem acento, caixa nem `_`: "Nome_Puxado" → "nome puxado". */
const labelKey = (raw: string) => fold(raw).replace(/[_\s]+/g, " ").trim()

/** Nome do cliente: o primeiro nome vem do "nome puxado", se houver, senão do primeiro rótulo NAME; as palavras, de todos. */
function clientOf(texts: string[]): ClientName {
  let pulledFirst: string | undefined
  let named: string | undefined
  const words = new Set<string>()
  for (const text of texts) {
    for (const rawLine of text.split(/\r?\n/)) {
      const match = LABEL.exec(stripPrefix(rawLine))
      if (!match || !match[2].trim()) continue
      const isPulled = PULLED_LABELS.has(labelKey(match[1]))
      const isName = NAME_LABELS.has(fold(match[1]).trim())
      if (!isPulled && !isName) continue
      for (const w of nameWords(match[2])) words.add(w)
      const first = fold(match[2].trim().split(/\s+/)[0])
      if (isPulled) pulledFirst ??= first
      else named ??= first
    }
  }
  return { first: pulledFirst ?? named, words }
}

/**
 * O agente que a linha (já sem o prefixo de log) indica: o nome completo sozinho ou uma palavra extra do agente (`words`).
 * No NAME nunca (é o cliente). No NOTE: só "Alice" ou o nome completo do agente valem; um texto com o mesmo primeiro
 * nome do cliente é o nome mais completo dele (cliente chamada Alice); qualquer outro texto com a palavra vale.
 */
function agentInLine(line: string, client: ClientName, agents: AgentDef[]): string | undefined {
  const aliases = aliasesOf(agents)
  const clientFirst = client.first
  const exact = knownAgentLine(line, agents, client)
  if (exact) return exact
  let body = line
  const label = LABEL.exec(line)
  if (label) {
    const name = fold(label[1]).trim()
    if (NAME_LABELS.has(name) || PULLED_LABELS.has(labelKey(label[1])) || FAMILY_LABELS.has(name)) return undefined
    if (NOTE_LABELS.has(name)) {
      const value = label[2].trim()
      const alone = fold(value.replace(/\s+/g, " ").replace(/[.,;:!]+$/, ""))
      const bare = aliases.find((alias) => alias.word === alone)
      if (bare) return bare.agent
      const known = knownAgentLine(value, agents, client)
      if (known) return known
      if (clientFirst && fold(value.split(/\s+/)[0] ?? "") === clientFirst) return undefined
      body = value
    }
  }
  const text = fold(body)
  return aliases.find((alias) => alias.pattern.test(text))?.agent
}

/** Agente reconhecido em qualquer linha do texto (o primeiro). */
export function findAgent(
  text: string,
  agents: AgentDef[] = DEFAULT_AGENTS,
  client: ClientName = clientOf([text]),
): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    const agent = agentInLine(stripPrefix(line), client, agents)
    if (agent) return agent
  }
  return undefined
}

/** Caracteres invisíveis que o Telegram/copiar-colar deixam no texto (largura zero, direção, espaço sem quebra). */
const INVISIBLE = /[​-‏‪-‮⁠﻿]/g
/** Marcas de formatação que ficam no texto quando o negrito/itálico vem como Markdown: **x**, __x__, *x*, `x`, ~~x~~. */
const FORMATTING = /[*`~]+|(?<![\p{L}\d])_+|_+(?![\p{L}\d])/gu

/** Consulta de CPF em outros formatos: "👤 NOME DO CLIENTE" é a linha do nome (vira "NAME: NOME DO CLIENTE"). */
const NAME_ICON = /^👤[\uFE0F\u200d]*\s*/u
/** Ícones (emoji) no começo da linha: "📋 CPF: 000..." → "CPF: 000...". */
const LEADING_ICONS = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200d\s]+/u

/**
 * Tira o começo de linha de logs colados ("[29-Oct-26 10:07 AM] Line 2: ") e o marcador de lista
 * ("• Nome: ...", "- CPF: ...").
 */
function stripPrefix(line: string): string {
  return line
    .replace(INVISIBLE, "")
    .replace(FORMATTING, "")
    .replace(/^\s*(?:\[[^\]]*\]\s*)?(?:Line\s*\d+\s*:\s*)?/i, "")
    .replace(NAME_ICON, "NAME: ")
    .replace(LEADING_ICONS, "")
    .replace(/^(?:[•●▪◦‣·*]\s*|[-–—]\s+)/u, "")
}

export interface ParsedMessage {
  /** Valor do rótulo NAME/NOME. */
  name?: string
  /** Valor do rótulo NOTE/NOTA/OBS. */
  note?: string
  /** Valor do rótulo "nome puxado" (o nome completo que chegou de outra consulta). */
  pulled?: string
  /** Valores do rótulo CPF. */
  cpfLabeled: string[]
  /** CPFs soltos, em linhas sem rótulo. */
  cpfLoose: string[]
  /** Linhas sem rótulo. */
  free: string[]
}

const LABEL = /^\s*([\p{L}][\p{L}\d _]{0,24}?)\s*:\s*(.*?)\s*$/u
const NAME_LABELS = new Set(["name", "nome", "nome completo", "nome do cliente", "cliente"])
const PULLED_LABELS = new Set(["nome puxado", "nomepuxado"])
/** Nomes de parentes (consulta de CPF traz "Mãe: ..."): nunca escolhem o agente. */
const FAMILY_LABELS = new Set(["mae", "pai", "nome da mae", "nome do pai", "conjuge"])
const NOTE_LABELS = new Set(["note", "nota", "obs", "observacao", "observacoes"])
const CPF_LABELS = new Set(["cpf"])
const CPF_LOOSE = /(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g

export function parseMessage(
  text: string,
  agents: AgentDef[] = DEFAULT_AGENTS,
  client: ClientName = clientOf([text]),
): ParsedMessage {
  const out: ParsedMessage = { cpfLabeled: [], cpfLoose: [], free: [] }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripPrefix(rawLine)
    if (agentInLine(line, client, agents)) {
      // Linha do agente: não é nome do cliente, mas um CPF escrito nela ainda vale.
      for (const found of line.matchAll(CPF_LOOSE)) out.cpfLoose.push(found[0])
      continue
    }
    const match = LABEL.exec(line)
    if (match) {
      const label = fold(match[1]).trim()
      const value = match[2]
      if (PULLED_LABELS.has(labelKey(match[1]))) out.pulled ??= value
      else if (NAME_LABELS.has(label)) out.name ??= value
      else if (NOTE_LABELS.has(label)) out.note ??= value
      else if (CPF_LABELS.has(label)) {
        if (value) out.cpfLabeled.push(value)
      }
      // Outros rótulos (Location, Age, Ph, Line 1 number...) não interessam.
      continue
    }
    out.free.push(line)
  }
  for (const line of out.free) {
    for (const found of line.matchAll(CPF_LOOSE)) out.cpfLoose.push(found[0])
  }
  return out
}

// --- nome -------------------------------------------------------------------------

/** Só letras, espaço, hífen, apóstrofo e ponto. Sem exigir sobrenome. */
function cleanWords(value: string | undefined): string | null {
  if (!value) return null
  const text = value.trim().replace(/\s+/g, " ")
  if (text.length < 2 || text.length > 80) return null
  return /^[\p{L}][\p{L}'’.\- ]*$/u.test(text) ? text : null
}

const FILLER = new Set([
  "termo", "termos", "confidencialidade", "de", "do", "da", "dos", "das", "para", "pra", "o", "a", "cliente",
  "nome", "completo", "cpf", "por", "favor", "pfv", "segue", "seguem", "dados",
])
const GREETINGS = new Set(["bom", "boa", "dia", "tarde", "noite", "oi", "ola", "obrigado", "obrigada", "valeu", "ok"])

/** Sem rótulo NAME: tenta uma linha que seja só um nome (depois de tirar números e palavras de enchimento). */
function freeName(lines: string[]): string | null {
  for (const line of lines) {
    const words = line.replace(/\d[\d.\-/]*/g, " ").split(/\s+/).filter(Boolean)
    while (words.length > 0 && FILLER.has(fold(words[0]))) words.shift()
    while (words.length > 0 && FILLER.has(fold(words[words.length - 1]))) words.pop()
    const name = cleanWords(words.join(" "))
    if (name && name.split(" ").length >= 2 && !words.some((w) => GREETINGS.has(fold(w)))) return name
  }
  return null
}

const firstName = (name: string) => fold(name.split(" ")[0])
const wordCount = (name: string) => name.split(" ").length

// --- cliente ----------------------------------------------------------------------

/** De onde veio o nome: "nome puxado", NOTE (nome mais completo), rótulo NAME ou uma linha solta. */
export type NameSource = "pulled" | "note" | "name" | "free"

export interface Extracted {
  nameSource?: NameSource
  /** Agente reconhecido nas mensagens (só os de KNOWN_AGENTS). */
  agent?: string
  name?: string
  /** Só os 11 dígitos. */
  cpf?: string
  /** O que impediu de montar o pedido, em português. */
  problems: string[]
}

/**
 * Tira nome e CPF do texto das mensagens (em ordem).
 * Nome: o do rótulo "nome puxado", se vier com o nome completo (nome e sobrenome); senão o do rótulo NAME, e se o
 * NOTE trouxer um nome mais completo com o MESMO primeiro nome, usa o do NOTE.
 */
export function extractClient(texts: string[], agents: AgentDef[] = DEFAULT_AGENTS): Extracted {
  const client = clientOf(texts)
  const parsed = texts.map((text) => parseMessage(text, agents, client))
  const problems: string[] = []
  const agent = texts.map((text) => findAgent(text, agents, client)).find((a) => a)

  // nome
  const nameRaw = parsed.map((p) => p.name).find((v) => v)
  const noteRaw = parsed.map((p) => p.note).find((v) => v)
  const labeled = cleanWords(nameRaw)
  const note = cleanWords(noteRaw)
  // "nome puxado" com o nome completo manda; vazio, com letras estranhas ou de uma palavra só: vale o NAME.
  const pulled = cleanWords(parsed.map((p) => p.pulled).find((v) => v))
  const usePulled = pulled !== null && wordCount(pulled) >= 2
  let name = usePulled ? pulled : (labeled ?? (nameRaw ? null : freeName(parsed.flatMap((p) => p.free))))
  let nameSource: NameSource = usePulled ? "pulled" : labeled ? "name" : "free"
  if (!usePulled && nameRaw && !labeled) problems.push(`O nome informado ("${nameRaw.slice(0, 40)}") tem caracteres que não são de um nome.`)
  if (!usePulled && name && note && labeled && firstName(note) === firstName(name) && wordCount(note) > wordCount(name)) {
    name = note
    nameSource = "note"
  }
  if (!name && !nameRaw && !usePulled) problems.push("Não achei o nome do cliente (use NAME: Nome Completo).")
  if (name && wordCount(name) < 2) {
    problems.push(`O nome "${name}" está incompleto (precisa de nome e sobrenome).`)
    name = null
  }

  // CPF
  const labeledCpf = parsed.flatMap((p) => p.cpfLabeled)
  const raw = labeledCpf.length > 0 ? labeledCpf : parsed.flatMap((p) => p.cpfLoose)
  const digits = [...new Set(raw.map((v) => v.replace(/\D/g, "")))]
  let cpf: string | undefined
  if (digits.length === 0) problems.push("Não achei o CPF (use CPF: 00000000000).")
  else if (digits.length > 1) problems.push("Há mais de um CPF nas mensagens; não sei qual usar.")
  else if (digits[0].length !== 11) problems.push("O CPF precisa ter 11 dígitos.")
  else if (!isValidCpf(digits[0])) problems.push("O CPF informado é inválido (os dígitos verificadores não conferem).")
  else cpf = digits[0]

  return { name: name ? restoreAccents(toProperName(name) ?? name) : undefined, nameSource, cpf, agent, problems }
}

// --- janela de 1 minuto -------------------------------------------------------------

export interface Msg {
  /** Id da mensagem no chat. */
  id: number
  /** Quando chegou (ms). */
  at: number
  text: string
}

export interface Ready {
  nameSource: NameSource
  triggerId: number
  name: string
  cpf: string
  /** Agente reconhecido nas mesmas mensagens, se houver. */
  agent?: string
  /** Qual documento (perfil) disparou o pedido, pela palavra-chave usada. */
  profileId: string
}

export interface Failure {
  triggerId: number
  problems: string[]
}

const byTime = (a: Msg, b: Msg) => a.at - b.at || a.id - b.id

/**
 * Acompanha as mensagens de UM chat. Um pedido nasce quando aparece a palavra-chave de algum documento; os
 * dados podem estar na mesma mensagem ou em outras até 1 minuto antes ou depois. Cada mensagem só serve a um pedido.
 */
export class RequestTracker {
  private msgs: Msg[] = []
  private used = new Set<number>()
  private reported = new Set<number>()

  constructor(
    private readonly windowMs = WINDOW_MS,
    private readonly profiles: DocumentProfile[] = DEFAULT_PROFILES,
    private readonly agents: AgentDef[] = DEFAULT_AGENTS,
  ) {}

  /** Registra a mensagem e devolve um pedido pronto, se com ela já dá para gerar o documento. */
  add(msg: Msg): Ready | null {
    this.msgs.push(msg)
    this.prune(msg.at)
    for (const trigger of this.pending()) {
      const profile = matchProfile(trigger.text, this.profiles)
      if (!profile) continue
      const extracted = extractClient(this.windowOf(trigger).map((m) => m.text), this.agents)
      if (extracted.name && extracted.cpf) {
        for (const m of this.windowOf(trigger)) this.used.add(m.id)
        return {
          triggerId: trigger.id,
          name: extracted.name,
          nameSource: extracted.nameSource ?? "name",
          cpf: extracted.cpf,
          agent: extracted.agent,
          profileId: profile.id,
        }
      }
    }
    return null
  }

  /** Dá a mensagem por usada (ex.: um agente já aplicado), para não valer de novo em outro pedido. */
  markUsed(id: number): void {
    this.used.add(id)
  }

  /** Pedidos cuja janela de 1 minuto acabou sem dados completos (cada um é devolvido uma vez só). */
  sweep(now: number): Failure[] {
    const failures: Failure[] = []
    for (const trigger of this.pending()) {
      if (now - trigger.at <= this.windowMs) continue
      const { problems } = extractClient(this.windowOf(trigger).map((m) => m.text), this.agents)
      this.reported.add(trigger.id)
      failures.push({ triggerId: trigger.id, problems: problems.length > 0 ? problems : ["Dados incompletos."] })
    }
    this.prune(now)
    return failures
  }

  private pending(): Msg[] {
    return this.msgs
      .filter((m) => !this.used.has(m.id) && !this.reported.has(m.id) && matchProfile(m.text, this.profiles))
      .sort(byTime)
  }

  private windowOf(trigger: Msg): Msg[] {
    return this.msgs.filter((m) => !this.used.has(m.id) && Math.abs(m.at - trigger.at) <= this.windowMs).sort(byTime)
  }

  private prune(now: number): void {
    const limit = now - this.windowMs * 3
    this.msgs = this.msgs.filter((m) => m.at >= limit)
    const alive = new Set(this.msgs.map((m) => m.id))
    for (const set of [this.used, this.reported]) for (const id of set) if (!alive.has(id)) set.delete(id)
  }
}
