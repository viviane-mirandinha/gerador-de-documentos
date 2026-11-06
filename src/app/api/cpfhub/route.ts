import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { clearStored, publicView, readCpfHub, storedCount, writeCpfHub } from "@/lib/cpfhub"
import { AppError } from "@/lib/errors"

const NO_STORE = { "Cache-Control": "no-store" }
const MAX_BODY_BYTES = 16 * 1024

/** Configuração da consulta de CPF, sem a chave (só os últimos 4 caracteres). */
export async function GET(): Promise<Response> {
  await connection()
  try {
    return Response.json({ ...publicView(await readCpfHub()), stored: await storedCount() }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}

/** Esquece os CPFs guardados em disco (a próxima consulta de cada um volta a falar com a API). */
export async function DELETE(): Promise<Response> {
  try {
    await clearStored()
    return Response.json({ stored: 0 }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) throw new AppError("invalid_cpfhub", "Configuração grande demais.", 413)
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      throw new AppError("bad_request", "Não consegui ler o envio. Tente de novo.")
    }
    return Response.json({ ...publicView(await writeCpfHub(body)), stored: await storedCount() }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
