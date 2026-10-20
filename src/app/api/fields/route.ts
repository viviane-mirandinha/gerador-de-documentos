import { errorResponse, readSource } from "@/lib/api"
import { extractFields } from "@/lib/template"

export async function POST(request: Request): Promise<Response> {
  try {
    const { name, bytes } = await readSource(request)
    const fields = extractFields(bytes)
    return Response.json({ fileName: name, fields }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return errorResponse(error)
  }
}
