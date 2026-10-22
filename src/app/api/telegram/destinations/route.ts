import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { AppError } from "@/lib/errors"
import { readTelegramConfig } from "@/lib/telegram"
import { readDestinations, writeDestinations } from "@/lib/telegram-store"

const NO_STORE = { "Cache-Control": "no-store" }
const MAX_BODY_BYTES = 256 * 1024

export async function GET(): Promise<Response> {
  await connection()
  try {
    const config = await readTelegramConfig()
    return Response.json(
      { configured: config !== null, destinations: await readDestinations(config) },
      { headers: NO_STORE },
    )
  } catch (error) {
    return errorResponse(error)
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) throw new AppError("invalid_destinations", "Lista grande demais.", 413)
    let body: { destinations?: unknown }
    try {
      body = JSON.parse(text) as { destinations?: unknown }
    } catch {
      throw new AppError("bad_request", "Não consegui ler o envio. Tente de novo.")
    }
    return Response.json({ destinations: await writeDestinations(body.destinations) }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
