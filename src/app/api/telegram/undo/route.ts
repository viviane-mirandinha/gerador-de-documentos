import { errorResponse } from "@/lib/api"
import { AppError } from "@/lib/errors"
import { deleteSentMessage, readTelegramConfig } from "@/lib/telegram"
import { parseChat } from "@/lib/telegram-destinations"
import { readDestinations } from "@/lib/telegram-store"

const NO_STORE = { "Cache-Control": "no-store" }

/** Apaga uma mensagem que este app acabou de enviar: `{ destination | chat, messageId }`. */
export async function POST(request: Request): Promise<Response> {
  try {
    const config = await readTelegramConfig()
    if (!config) {
      throw new AppError("telegram_not_configured", "O Telegram ainda não foi configurado. Rode `pnpm telegram`.", 503)
    }
    const body = (await request.json().catch(() => null)) as {
      destination?: unknown
      chat?: Record<string, unknown>
      messageId?: unknown
    } | null
    if (typeof body?.messageId !== "number" || !Number.isSafeInteger(body.messageId) || body.messageId <= 0) {
      throw new AppError("bad_request", "Mensagem inválida.")
    }
    let chat
    if (typeof body.destination === "string") {
      chat = (await readDestinations(config)).find((d) => d.id === body.destination)?.chat
      if (!chat) throw new AppError("bad_request", "Esse destino não existe mais.", 404)
    } else if (body.chat && typeof body.chat === "object") {
      chat = parseChat(body.chat)
    } else {
      throw new AppError("bad_request", "Informe o destino da mensagem.")
    }
    await deleteSentMessage(config, chat, body.messageId)
    return Response.json({ ok: true }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
