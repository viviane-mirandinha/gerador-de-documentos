import { errorResponse } from "@/lib/api"
import { recordHistory } from "@/lib/history"
import { buildPdf } from "@/lib/pdf-job"

export async function POST(request: Request): Promise<Response> {
  try {
    const { pdf, fileName, document, client } = await buildPdf(request)
    // A prévia na tela de revisão usa a mesma rota, mas não conta como documento gerado.
    if (new URL(request.url).searchParams.get("preview") !== "1") {
      await recordHistory({ document, client, action: "download" })
    }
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
