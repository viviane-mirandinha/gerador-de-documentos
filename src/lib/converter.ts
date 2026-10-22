import { AppError } from "./errors"
import { convertWithLibreOffice, resolveSoffice, type SofficeLauncher } from "./soffice"
import { convertWithWord, detectWord, type WordPlatform } from "./word"

export type ConverterKind = "word" | "libreoffice"

export interface Converter {
  kind: ConverterKind
  label: string
  convert(docx: Buffer): Promise<Buffer>
}

export interface ConverterDeps {
  detectWord(): Promise<WordPlatform | null>
  resolveSoffice(): Promise<SofficeLauncher | null>
  convertWithWord(docx: Buffer, platform: WordPlatform): Promise<Buffer>
  convertWithLibreOffice(docx: Buffer, launcher: SofficeLauncher): Promise<Buffer>
}

const defaultDeps: ConverterDeps = {
  detectWord,
  resolveSoffice,
  convertWithWord,
  convertWithLibreOffice,
}

/**
 * Conversores disponíveis, na ordem de preferência: Word, depois LibreOffice.
 * `CONVERTER=word|libreoffice` limita a um só (útil para testar).
 */
export async function findConverters(deps: ConverterDeps = defaultDeps): Promise<Converter[]> {
  const only = process.env.CONVERTER?.trim().toLowerCase()
  const list: Converter[] = []

  if (only !== "libreoffice") {
    const platform = await deps.detectWord()
    if (platform) {
      list.push({
        kind: "word",
        label: "Microsoft Word",
        convert: (docx) => deps.convertWithWord(docx, platform),
      })
    }
  }
  if (only !== "word") {
    const launcher = await deps.resolveSoffice()
    if (launcher) {
      list.push({
        kind: "libreoffice",
        label: "LibreOffice",
        convert: (docx) => deps.convertWithLibreOffice(docx, launcher),
      })
    }
  }
  return list
}

export function noConverterError(): AppError {
  return new AppError(
    "no_converter",
    [
      "Não encontrei o Microsoft Word nem o LibreOffice para converter em PDF.",
      "Instale um dos dois: Word (Microsoft Office) no Windows/macOS, ou o LibreOffice grátis em libreoffice.org/download",
      "(macOS: `brew install --cask libreoffice`; Linux: `sudo apt install libreoffice-writer` ou `flatpak install flathub org.libreoffice.LibreOffice`).",
      "Se o LibreOffice estiver em outro lugar, defina SOFFICE_PATH com o caminho do soffice.",
    ].join(" "),
    503,
  )
}

/**
 * Tenta cada conversor na ordem. Se o Word achado falhar ou travar, cai para o LibreOffice.
 */
export async function convertWith(
  docx: Buffer,
  converters: Converter[],
): Promise<{ pdf: Buffer; used: ConverterKind }> {
  if (converters.length === 0) throw noConverterError()
  let lastError: unknown
  for (const converter of converters) {
    try {
      return { pdf: await converter.convert(docx), used: converter.kind }
    } catch (error) {
      lastError = error
      const recoverable =
        error instanceof AppError &&
        (error.code === "convert_failed" || error.code === "convert_timeout")
      if (!recoverable) throw error
      console.error(`[gerador-pdf] ${converter.kind} falhou (${error.code}); tentando o próximo`)
    }
  }
  throw lastError
}

// --- fila: uma conversão por vez -------------------------------------------

const globalQueue = globalThis as typeof globalThis & { __pdfQueue?: Promise<unknown> }

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const previous = globalQueue.__pdfQueue ?? Promise.resolve()
  const next = previous.then(job, job)
  globalQueue.__pdfQueue = next.catch(() => undefined)
  return next
}

// --- atalhos para ficar rápido ----------------------------------------------

const globalCache = globalThis as typeof globalThis & {
  __converters?: { at: number; list: Converter[] }
  __pdfCache?: Map<string, { at: number; pdf: Buffer }>
}

const DETECTION_TTL_MS = 60_000
const PDF_TTL_MS = 10 * 60_000
const PDF_CACHE_MAX = 6

/** A procura pelo Word/LibreOffice custa algumas dezenas de ms: repete só uma vez por minuto. */
async function cachedConverters(): Promise<Converter[]> {
  const known = globalCache.__converters
  if (known && Date.now() - known.at < DETECTION_TTL_MS && known.list.length > 0) return known.list
  const list = await findConverters()
  globalCache.__converters = { at: Date.now(), list }
  return list
}

/** Converte um .docx em PDF e diz qual programa fez o trabalho. */
export function convertDocxToPdfWithInfo(docx: Buffer): Promise<{ pdf: Buffer; used: ConverterKind }> {
  return enqueue(async () => {
    try {
      return await convertWith(docx, await cachedConverters())
    } catch (error) {
      globalCache.__converters = undefined
      throw error
    }
  })
}

/**
 * Converte um .docx em PDF: Word se houver, senão LibreOffice, senão erro orientando a instalar.
 * Com `cacheKey` (hash do modelo + valores), o mesmo documento pedido de novo (prévia, depois baixar ou enviar)
 * sai na hora, sem converter outra vez.
 */
export function convertDocxToPdf(docx: Buffer, cacheKey?: string): Promise<Buffer> {
  if (!cacheKey) return convertDocxToPdfWithInfo(docx).then((r) => r.pdf)
  return enqueue(async () => {
    const cache = (globalCache.__pdfCache ??= new Map())
    const now = Date.now()
    for (const [key, entry] of cache) if (now - entry.at > PDF_TTL_MS) cache.delete(key)
    const hit = cache.get(cacheKey)
    if (hit) return hit.pdf
    let pdf: Buffer
    try {
      pdf = (await convertWith(docx, await cachedConverters())).pdf
    } catch (error) {
      globalCache.__converters = undefined
      throw error
    }
    cache.set(cacheKey, { at: Date.now(), pdf })
    while (cache.size > PDF_CACHE_MAX) cache.delete(cache.keys().next().value as string)
    return pdf
  })
}
