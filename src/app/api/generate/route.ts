import { errorResponse } from "@/lib/api"
import { buildPdf } from "@/lib/pdf-job"

export async function POST(request: Request): Promise<Response> {
  try {
    const { pdf, fileName } = await buildPdf(request)
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Content-Length": String(pdf.length),
        "Cache-Control": "no-store",
      },
    })
  } catch (error) {
    return errorResponse(error)
  }
}
