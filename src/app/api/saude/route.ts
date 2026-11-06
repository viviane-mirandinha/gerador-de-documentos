import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { quickChecks, testPdfConversion, testTelegram } from "@/lib/health"

const NO_STORE = { "Cache-Control": "no-store" }

/** Verificações rápidas do ambiente. */
export async function GET(): Promise<Response> {
  await connection()
  try {
    return Response.json({ checks: await quickChecks() }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}

/** Verificação demorada de um item: `{ check: "pdf" | "telegram" }`. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json().catch(() => null)) as { check?: unknown } | null
    if (body?.check !== "pdf" && body?.check !== "telegram") {
      return Response.json({ code: "bad_request", message: "Verificação desconhecida." }, { status: 400 })
    }
    const check = body.check === "pdf" ? await testPdfConversion() : await testTelegram()
    return Response.json({ check }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
