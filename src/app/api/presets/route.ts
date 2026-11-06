import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { AppError } from "@/lib/errors"
import { readPresets, writePresets } from "@/lib/presets-store"

const NO_STORE = { "Cache-Control": "no-store" }
const MAX_BODY_BYTES = 1024 * 1024

export async function GET(): Promise<Response> {
  // Lê o arquivo a cada chamada (nunca pré-renderizado nem em cache).
  await connection()
  try {
    return Response.json({ presets: await readPresets() }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) {
      throw new AppError("invalid_presets", "Configurações grandes demais.", 413)
    }
    let body: { presets?: unknown }
    try {
      body = JSON.parse(text) as { presets?: unknown }
    } catch {
      throw new AppError("bad_request", "Não consegui ler o envio. Tente de novo.")
    }
    return Response.json({ presets: await writePresets(body.presets) }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
