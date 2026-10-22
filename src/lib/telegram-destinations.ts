import { AppError } from "./errors"

/**
 * Cores dos botões de envio. Tons sóbrios e de saturação parecida, para combinarem entre si no tema
 * escuro. As classes ficam escritas por extenso para o Tailwind enxergá-las.
 */
export const DESTINATION_COLORS = {
  azul: {
    name: "Azul",
    swatch: "#229ED9",
    button: "bg-[#229ED9] text-white hover:bg-[#1c8bc0] focus-visible:ring-[#229ED9]/50",
  },
  turquesa: {
    name: "Turquesa",
    swatch: "#2A9DA8",
    button: "bg-[#2A9DA8] text-white hover:bg-[#228891] focus-visible:ring-[#2A9DA8]/50",
  },
  esmeralda: {
    name: "Esmeralda",
    swatch: "#2F9E7A",
    button: "bg-[#2F9E7A] text-white hover:bg-[#278666] focus-visible:ring-[#2F9E7A]/50",
  },
  ambar: {
    name: "Âmbar",
    swatch: "#C98A1A",
    button: "bg-[#C98A1A] text-white hover:bg-[#B37A14] focus-visible:ring-[#C98A1A]/50",
  },
  coral: {
    name: "Coral",
    swatch: "#DB6A55",
    button: "bg-[#DB6A55] text-white hover:bg-[#C45A46] focus-visible:ring-[#DB6A55]/50",
  },
  rosa: {
    name: "Rosa",
    swatch: "#CC5C8A",
    button: "bg-[#CC5C8A] text-white hover:bg-[#B64D78] focus-visible:ring-[#CC5C8A]/50",
  },
  violeta: {
    name: "Violeta",
    swatch: "#7C6CD6",
    button: "bg-[#7C6CD6] text-white hover:bg-[#6A5BC0] focus-visible:ring-[#7C6CD6]/50",
  },
  grafite: {
    name: "Grafite",
    swatch: "#5B6B7F",
    button: "bg-[#5B6B7F] text-white hover:bg-[#4C5A6C] focus-visible:ring-[#5B6B7F]/50",
  },
} as const

export type DestinationColor = keyof typeof DESTINATION_COLORS
export const COLOR_KEYS = Object.keys(DESTINATION_COLORS) as DestinationColor[]

export type ChatKind = "user" | "group" | "channel" | "saved"

export const KIND_LABEL: Record<ChatKind, string> = {
  user: "Pessoa",
  group: "Grupo",
  channel: "Canal",
  saved: "Mensagens salvas",
}

/** Um chat do Telegram que o app sabe achar de novo. */
export interface ChatInfo {
  /** Id do chat (com sinal, como o Telegram usa) ou "me" para as Mensagens salvas. */
  id: string
  title: string
  kind: ChatKind
  username?: string
  /**
   * Chave de acesso do chat para esta conta (só pessoas e canais/supergrupos). Com ela o envio vai direto,
   * sem procurar o chat na lista de conversas.
   */
  accessHash?: string
}

/** Um botão de envio: nome, cor e o chat para onde ele manda. */
export interface Destination {
  id: string
  label: string
  color: DestinationColor
  chat: ChatInfo
}

export const MAX_DESTINATIONS = 12
export const MAX_LABEL_LENGTH = 30

function fail(message: string): never {
  throw new AppError("invalid_destinations", message)
}

const KINDS: ChatKind[] = ["user", "group", "channel", "saved"]

/** Valida e limpa um chat vindo da tela. `label` só serve para a mensagem de erro. */
export function parseChat(chat: Record<string, unknown>, label = "o destino"): ChatInfo {
  if (typeof chat.id !== "string" || typeof chat.title !== "string" || !KINDS.includes(chat.kind as ChatKind)) {
    fail("Formato de destinos inválido.")
  }
  if (!/^(me|-?\d{1,20})$/.test(chat.id)) fail(`O chat de "${label}" é inválido. Escolha de novo.`)
  const username =
    typeof chat.username === "string" && /^[A-Za-z0-9_]{4,32}$/.test(chat.username) ? chat.username : undefined
  const accessHash =
    typeof chat.accessHash === "string" && /^-?\d{1,20}$/.test(chat.accessHash) ? chat.accessHash : undefined
  return { id: chat.id, title: chat.title.trim().slice(0, 200), kind: chat.kind as ChatKind, username, accessHash }
}

/** Valida e limpa a lista de destinos. Lança `AppError` com mensagem pronta para a tela. */
export function parseDestinations(input: unknown): Destination[] {
  if (!Array.isArray(input)) fail("Formato de destinos inválido.")
  if (input.length > MAX_DESTINATIONS) fail(`No máximo ${MAX_DESTINATIONS} destinos.`)
  const labels = new Set<string>()
  const ids = new Set<string>()
  return input.map((item: unknown) => {
    const raw = item as Record<string, unknown> | null
    const chat = raw?.chat as Record<string, unknown> | null | undefined
    if (
      !raw ||
      typeof raw.label !== "string" ||
      typeof raw.color !== "string" ||
      !chat ||
      typeof chat.id !== "string" ||
      typeof chat.title !== "string" ||
      typeof chat.kind !== "string"
    ) {
      fail("Formato de destinos inválido.")
    }
    const label = raw.label.trim().replace(/\s+/g, " ")
    if (!label) fail("Todo destino precisa de um nome.")
    if (label.length > MAX_LABEL_LENGTH) fail(`O nome "${label.slice(0, 12)}…" passa de ${MAX_LABEL_LENGTH} letras.`)
    const labelKey = label.toLocaleLowerCase("pt-BR")
    if (labels.has(labelKey)) fail(`O nome "${label}" aparece mais de uma vez.`)
    labels.add(labelKey)

    if (!(raw.color in DESTINATION_COLORS)) fail(`A cor de "${label}" não é uma das opções.`)
    const parsedChat = parseChat(chat, label)

    const rawId = typeof raw.id === "string" && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : globalThis.crypto.randomUUID()
    const id = ids.has(rawId) ? globalThis.crypto.randomUUID() : rawId
    ids.add(id)

    return {
      id,
      label,
      color: raw.color as DestinationColor,
      chat: parsedChat,
    }
  })
}
