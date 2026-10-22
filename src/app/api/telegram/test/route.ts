import { errorResponse } from "@/lib/api"
import { AppError } from "@/lib/errors"
import { readTelegramConfig, sendTestToTelegram } from "@/lib/telegram"
import { parseChat } from "@/lib/telegram-destinations"
import { readDestinations, saveAccessHash } from "@/lib/telegram-store"

const NO_STORE = { "Cache-Control": "no-store" }

/** Manda uma mensagem de teste para o chat de um destino (salvo ou ainda não salvo). */
export async function POST(request: Request): Promise<Response> {
  try {
    const config = await readTelegramConfig()
    if (!config) {
      throw new AppError("telegram_not_configured", "O Telegram ainda não foi configurado. Rode `pnpm telegram`.", 503)
    }
    const body = (await request.json().catch(() => null)) as {
      chat?: Record<string, unknown>
      label?: unknown
      destination?: unknown
    } | null
    if (!body?.chat || typeof body.chat !== "object") throw new AppError("bad_request", "Escolha um chat para testar.")
    const chat = parseChat(body.chat)
    const label = typeof body.label === "string" ? body.label.slice(0, 30) : undefined
    const sent = await sendTestToTelegram(config, chat, label)
    if (typeof body.destination === "string") {
      const saved = (await readDestinations(config)).some((d) => d.id === body.destination)
      if (saved) await saveAccessHash(body.destination, sent.accessHash)
    }
    return Response.json({ messageId: sent.messageId, chat: chat.title }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
