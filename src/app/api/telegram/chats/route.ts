import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { AppError } from "@/lib/errors"
import { listChats, readTelegramConfig, resolveChat } from "@/lib/telegram"

const NO_STORE = { "Cache-Control": "no-store" }

async function requireConfig() {
  const config = await readTelegramConfig()
  if (!config) {
    throw new AppError("telegram_not_configured", "O Telegram ainda não foi configurado. Rode `pnpm telegram`.", 503)
  }
  return config
}

/** Chats recentes da conta, para escolher o destino de um botão. */
export async function GET(): Promise<Response> {
  await connection()
  try {
    return Response.json({ chats: await listChats(await requireConfig()) }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}

/** Acha um chat público por `@usuario` ou link `t.me/usuario`. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json().catch(() => null)) as { query?: unknown } | null
    if (typeof body?.query !== "string" || body.query.length > 200) {
      throw new AppError("bad_request", "Digite um @usuário ou link t.me.")
    }
    return Response.json({ chat: await resolveChat(await requireConfig(), body.query) }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
