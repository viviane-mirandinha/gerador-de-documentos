import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { clearHistory, readHistory } from "@/lib/history"

const NO_STORE = { "Cache-Control": "no-store" }

export async function GET(): Promise<Response> {
  await connection()
  try {
    return Response.json({ entries: await readHistory() }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}

export async function DELETE(): Promise<Response> {
  try {
    await clearHistory()
    return Response.json({ entries: [] }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
