"use client"

import {
  ArrowLeft,
  Check,
  ClipboardCopy,
  Copy,
  FileDown,
  Eye,
  FilePlus2,
  LoaderCircle,
  Search,
  Send,
  Star,
  Undo2,
  X,
} from "lucide-react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { TemplateField } from "@/lib/fields"
import { autoFillValue } from "@/lib/autofill"
import { applyLookup, type CpfHubData, type CpfHubLabels, type CpfHubMapping } from "@/lib/cpfhub-shared"
import { brasiliaDate, brasiliaDateTime, brasiliaLongDate } from "@/lib/brasilia"
import { buildPdfFileName, buildTelegramText, resolvePicks, type FileNamePicks } from "@/lib/filename"
import { formatValue } from "@/lib/format"
import {
  applicableClientValues,
  clearDraft,
  draftValues,
  getDraft,
  getFavorites,
  forgetClient,
  getClients,
  clientDocument,
  getRasterizeChoice,
  getRecents,
  groupTemplates,
  pickClientValues,
  pushRecent,
  saveDraft,
  saveRasterizeChoice,
  saveClient,
  timeAgo,
  toggleFavorite,
  type LastClient,
} from "@/lib/memory"
import { isNameCaseField, toProperName } from "@/lib/name-case"
import { presetValues, type Preset } from "@/lib/presets"
import { DESTINATION_COLORS, type DestinationColor } from "@/lib/telegram-destinations"
import { cn } from "@/lib/utils"

const MAX_BYTES = 20 * 1024 * 1024
const STEPS = ["Modelo", "Preencher", "Revisar e gerar"] as const

type Step = 0 | 1 | 2

interface TelegramStatus {
  configured: boolean
  destinations: { id: string; label: string; color: DestinationColor; chat: string }[]
}

type Mode = "download" | "copy"

type Source = { kind: "upload"; file: File } | { kind: "folder"; name: string }

interface FolderTemplate {
  name: string
  size: number
  modifiedAt: string
}

function choiceToPick(choice: string): string | null | undefined {
  if (choice === "auto") return undefined
  if (choice === "none") return null
  return choice.slice(2)
}

function sourceName(source: Source): string {
  return source.kind === "upload" ? source.file.name : source.name
}

function sourceBody(source: Source): FormData {
  const body = new FormData()
  if (source.kind === "upload") body.append("file", source.file)
  else body.append("template", source.name)
  return body
}

const GROUP_LABEL = { favoritos: "Favoritos", recentes: "Recentes", outros: "Outros" } as const

const PLACEHOLDERS: Partial<Record<TemplateField["type"], string>> = {
  currency: "1.234,56",
  cpf: "000.000.000-00",
  cnpj: "00.000.000/0000-00",
}

function fileNameFromHeader(header: string | null): string {
  if (header) {
    const star = /filename\*=UTF-8''([^;]+)/i.exec(header)
    if (star) {
      try {
        return decodeURIComponent(star[1])
      } catch {
        /* usa o próximo formato */
      }
    }
    const plain = /filename="?([^";]+)"?/i.exec(header)
    if (plain) return plain[1]
  }
  return "documento.pdf"
}

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { message?: string }
    if (data.message) return data.message
  } catch {
    /* corpo não era JSON */
  }
  return "Algo deu errado. Tente de novo."
}

export function Generator() {
  const [step, setStep] = useState<Step>(0)
  const [source, setSource] = useState<Source | null>(null)
  const [folder, setFolder] = useState<{ dir: string; templates: FolderTemplate[] } | null>(null)
  const [folderError, setFolderError] = useState(false)
  const [fields, setFields] = useState<TemplateField[]>([])
  const [values, setValues] = useState<Record<string, string>>({})
  const [presets, setPresets] = useState<Preset[]>([])
  const [busy, setBusy] = useState<"reading" | "generating" | "copying" | "sending" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const [done, setDone] = useState<{ mode: Mode; name: string; rasterized: boolean } | null>(null)
  // "auto" | "none" | "f:<campo>" para o campo do nome e do CPF no nome do arquivo.
  const [nameChoice, setNameChoice] = useState("auto")
  const [cpfChoice, setCpfChoice] = useState("auto")
  const [pendingMode, setPendingMode] = useState<Mode>("download")
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const review = useMemo(
    () =>
      fields.map((field) => {
        const raw = values[field.name] ?? ""
        const result = formatValue(field.type, raw)
        return { field, text: result.text, empty: result.text === "", invalid: !result.valid }
      }),
    [fields, values],
  )
  const emptyCount = review.filter((r) => r.empty).length
  const picks: FileNamePicks = {
    nameField: choiceToPick(nameChoice),
    cpfField: choiceToPick(cpfChoice),
  }
  const pdfName = source ? buildPdfFileName(sourceName(source), fields, values, picks) : ""
  const autoPicks = resolvePicks(fields, values)
  // Botão "Buscar dados" só no CPF do cliente (o mesmo que vai no nome do arquivo), não em CPF de testemunha etc.
  const lookupField = resolvePicks(fields, values, picks).cpf?.name
  // A consulta tem duas fontes: a 1ª é a apicpf; se falhar, o botão passa a oferecer a CPFHub (só se o usuário clicar).
  // `digits` é o CPF a que o resultado se refere: mudou o CPF, o resultado e a oferta somem.
  const [lookup, setLookup] = useState<{ busy: boolean; ok?: boolean; text?: string; digits?: string; offerCpfhub?: boolean }>({
    busy: false,
  })
  const telegramText = source ? buildTelegramText(sourceName(source), fields, values, picks) : ""
  const [telegramCopied, setTelegramCopied] = useState(false)
  const [telegram, setTelegram] = useState<TelegramStatus | null>(null)
  const [sendingId, setSendingId] = useState<string | null>(null)
  const [sent, setSent] = useState<{ label: string; chat: string; destination: string; messageId: number; rasterized: boolean } | null>(null)
  const [undoing, setUndoing] = useState(false)
  const [undone, setUndone] = useState(false)
  // Nomes digitados em MAIÚSCULAS e convertidos: guarda o original para o botão "RETORNAR PRA MAIÚSCULO".
  const [caps, setCaps] = useState<Record<string, { original: string; converted: string; reverted: boolean }>>({})
  // Lembranças do navegador: favoritos, modelos recentes, último cliente e rascunho restaurado.
  const [favorites, setFavorites] = useState<string[]>([])
  const [recents, setRecents] = useState<string[]>([])
  const [clients, setClients] = useState<LastClient[]>([])
  const [restored, setRestored] = useState<number | null>(null)
  // Prévia do PDF na revisão (URL temporária do navegador; o arquivo não é guardado).
  const [preview, setPreview] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  // Entrega em imagem: cada página vira desenho, então o PDF deixa de ter texto selecionável.
  // A escolha fica guardada no navegador (vale para os próximos documentos).
  const [rasterize, setRasterize] = useState(false)
  // Cada pedido de prévia tem um número; resposta de um pedido antigo (ex.: usuário voltou a editar) é descartada.
  const previewRun = useRef(0)
  const lastRunValues = useRef<string | null>(null)
  // Versão (data + tamanho) do modelo da pasta que está aberto: muda quando ele é editado e salvo.
  const openStamp = useRef<string | null>(null)
  const liveRef = useRef<{ source: Source | null; step: number; busy: string | null }>({ source: null, step: 0, busy: null })

  useEffect(() => {
    liveRef.current = { source, step, busy }
  })

  const loadFolder = useCallback(async () => {
    try {
      const response = await fetch("/api/templates", { cache: "no-store" })
      if (!response.ok) throw new Error()
      setFolder((await response.json()) as { dir: string; templates: FolderTemplate[] })
      setFolderError(false)
    } catch {
      setFolderError(true)
    }
  }, [])

  // Mantém a lista e o modelo aberto em dia com a pasta: ao abrir, ao voltar para a aba e a cada 3 s.
  // Se o modelo aberto foi editado e salvo, relê os campos sem perder o que já foi digitado.
  useEffect(() => {
    let cancelled = false
    let running = false
    const stampOf = (t: FolderTemplate) => `${t.modifiedAt}|${t.size}`
    async function sync() {
      if (running || document.visibilityState !== "visible") return
      running = true
      try {
        const response = await fetch("/api/templates", { cache: "no-store" })
        if (!response.ok) throw new Error()
        const data = (await response.json()) as { dir: string; templates: FolderTemplate[] }
        if (cancelled) return
        setFolder((current) => (JSON.stringify(current) === JSON.stringify(data) ? current : data))
        setFolderError(false)
        const { source: open, step: openStep, busy: openBusy } = liveRef.current
        if (open?.kind !== "folder" || openStep !== 1 || openBusy !== null) return
        const found = data.templates.find((t) => t.name === open.name)
        if (!found || openStamp.current === null || stampOf(found) === openStamp.current) return
        const body = new FormData()
        body.append("template", open.name)
        const fieldsResponse = await fetch("/api/fields", { method: "POST", body })
        if (!fieldsResponse.ok || cancelled) return
        const fresh = (await fieldsResponse.json()) as { fields: TemplateField[] }
        if (cancelled) return
        openStamp.current = stampOf(found)
        setFields(fresh.fields)
        setValues((current) =>
          Object.fromEntries(fresh.fields.map((f) => [f.name, current[f.name] ?? (f.autoFill ? autoFillValue(f.autoFill, new Date()) : "")])),
        )
        dropPreview()
      } catch {
        if (!cancelled) setFolderError(true)
      } finally {
        running = false
      }
    }
    void sync()
    const timer = setInterval(() => void sync(), 3000)
    window.addEventListener("focus", sync)
    document.addEventListener("visibilitychange", sync)
    return () => {
      cancelled = true
      clearInterval(timer)
      window.removeEventListener("focus", sync)
      document.removeEventListener("visibilitychange", sync)
    }
  }, [])

  // Lê as lembranças do navegador (só existem no cliente).
  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      setFavorites(getFavorites())
      setRecents(getRecents())
      setClients(getClients())
      setRasterize(getRasterizeChoice())
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Guarda o rascunho enquanto o usuário preenche (some ao gerar o documento ou depois de 7 dias).
  useEffect(() => {
    if (step !== 1 || !source) return
    const typed = draftValues(fields, values)
    // Voltar para editar um documento já gerado não recria o rascunho dele.
    if (JSON.stringify(typed) === lastRunValues.current) return
    const timer = setTimeout(() => saveDraft(sourceName(source), typed), 600)
    return () => clearTimeout(timer)
  }, [step, source, fields, values])

  // Solta a URL temporária da prévia quando ela muda ou a página fecha.
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview)
    },
    [preview],
  )

  // Lê os botões de envio do Telegram ao abrir e ao voltar para esta aba (podem ter mudado em Configurações).
  useEffect(() => {
    let cancelled = false
    function load() {
      if (document.visibilityState !== "visible") return
      fetch("/api/telegram", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error())))
        .then((data: TelegramStatus) => {
          if (!cancelled) setTelegram(data)
        })
        .catch(() => {
          if (!cancelled) setTelegram((current) => current ?? { configured: false, destinations: [] })
        })
    }
    load()
    window.addEventListener("focus", load)
    document.addEventListener("visibilitychange", load)
    return () => {
      cancelled = true
      window.removeEventListener("focus", load)
      document.removeEventListener("visibilitychange", load)
    }
  }, [])

  // Ao voltar para esta aba (ex.: depois de editar Configurações em outra), relê os predefinidos.
  useEffect(() => {
    function refresh() {
      if (document.visibilityState !== "visible") return
      fetch("/api/presets", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error())))
        .then((data: { presets: Preset[] }) => setPresets(data.presets))
        .catch(() => {
          /* mantém os que já estavam */
        })
    }
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [])

  function reset() {
    setNameChoice("auto")
    setCpfChoice("auto")
    setLookup({ busy: false })
    setStep(0)
    setSource(null)
    setFields([])
    setValues({})
    dropPreview()
    setRestored(null)
    setCaps({})
    setError(null)
    setConfirmEmpty(false)
    setSent(null)
    setUndone(false)
    setDone(null)
    if (inputRef.current) inputRef.current.value = ""
  }

  async function openSource(next: Source) {
    setError(null)
    setDone(null)
    if (next.kind === "upload") {
      if (!/\.docx$/i.test(next.file.name)) {
        setError("Escolha um arquivo do Word com a extensão .docx.")
        return
      }
      if (next.file.size > MAX_BYTES) {
        setError("O arquivo passa de 20 MB. Use um modelo menor.")
        return
      }
    }
    setBusy("reading")
    // Relê os predefinidos a cada modelo aberto (podem ter mudado em Configurações).
    const presetsRequest = fetch("/api/presets", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<{ presets: Preset[] }>) : null))
      .catch(() => null)
    try {
      const response = await fetch("/api/fields", { method: "POST", body: sourceBody(next) })
      if (!response.ok) {
        setError(await readError(response))
        if (next.kind === "folder") void loadFolder()
        return
      }
      const data = (await response.json()) as { fields: TemplateField[] }
      const info = next.kind === "folder" ? folder?.templates.find((t) => t.name === next.name) : undefined
      openStamp.current = info ? `${info.modifiedAt}|${info.size}` : null
      const loaded = await presetsRequest
      if (loaded) setPresets(loaded.presets)
      setSource(next)
      setNameChoice("auto")
      setCpfChoice("auto")
      setFields(data.fields)
      const now = new Date()
      const draft = getDraft(sourceName(next))
      setRestored(draft ? draft.savedAt : null)
      setValues(
        Object.fromEntries(
          data.fields.map((f) => [
            f.name,
            f.autoFill ? autoFillValue(f.autoFill, now) : (draft?.values[f.name] ?? ""),
          ]),
        ),
      )
      setCaps({})
      setConfirmEmpty(false)
      setStep(1)
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setBusy(null)
    }
  }

  function handleFile(picked: File | undefined) {
    if (picked) void openSource({ kind: "upload", file: picked })
  }

  function setValue(name: string, value: string) {
    setValues((current) => ({ ...current, [name]: value }))
    setConfirmEmpty(false)
  }

  /** Aplica a máscara (CPF, CNPJ, valor) quando o valor estiver num formato reconhecido. */
  function masked(field: TemplateField, value: string): string {
    if (field.type === "date" || field.type === "text" || field.type === "textarea") return value
    const result = formatValue(field.type, value)
    return result.valid ? result.text : value
  }

  /** Nome em MAIÚSCULAS vira "Nome Próprio", exceto se o usuário já pediu para manter assim. */
  function convertName(field: TemplateField, value: string): string {
    if (!isNameCaseField(field.name)) return value
    const kept = caps[field.name]
    const collapsed = value.trim().replace(/\s+/g, " ")
    if (kept?.reverted && kept.original === collapsed) return value
    const proper = toProperName(value)
    if (proper === null) return value
    setCaps((current) => ({
      ...current,
      [field.name]: { original: collapsed, converted: proper, reverted: false },
    }))
    return proper
  }

  /** Ao sair do campo, aplica a máscara (e a conversão do nome) para o usuário já ver o resultado. */
  function formatOnBlur(field: TemplateField) {
    const value = values[field.name] ?? ""
    const next = convertName(field, masked(field, value))
    if (next !== value) setValue(field.name, next)
  }

  /** Antes de revisar (Enter no campo não dispara o blur): aplica a conversão do nome. */
  function convertNames(): Record<string, string> {
    const next = { ...values }
    for (const field of fields) next[field.name] = convertName(field, values[field.name] ?? "")
    setValues(next)
    return next
  }

  function revertToUppercase(name: string) {
    const entry = caps[name]
    if (!entry) return
    setCaps((current) => ({ ...current, [name]: { ...entry, reverted: true } }))
    setValue(name, entry.original)
  }

  /** Depois de um documento pronto: lembra o cliente e o modelo e apaga o rascunho. */
  function rememberRun() {
    if (!source) return
    const name = sourceName(source)
    const client = pickClientValues(fields, values)
    const nameField = resolvePicks(fields, values, picks).client
    setClients(saveClient({ label: nameField ? (values[nameField.name] ?? "").trim() : "", values: client }))
    setRecents(pushRecent(name))
    clearDraft(name)
    lastRunValues.current = JSON.stringify(draftValues(fields, values))
    setRestored(null)
  }

  /**
   * Consulta o CPF digitado (pelo servidor) e preenche os campos que a configuração indica. A 1ª fonte é a apicpf;
   * a CPFHub só é consultada quando `provider` é "cpfhub", ou seja, depois de o usuário clicar no botão trocado.
   */
  async function lookupCpfData(cpfFieldName: string, provider: "apicpf" | "cpfhub") {
    const digits = (values[cpfFieldName] ?? "").replace(/\D/g, "")
    setLookup({ busy: true, digits, offerCpfhub: provider === "cpfhub" })
    try {
      const response = await fetch("/api/cpfhub/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cpf: values[cpfFieldName] ?? "", provider }),
      })
      if (!response.ok) {
        let message = "Algo deu errado. Tente de novo."
        let fallback = false
        try {
          const body = (await response.json()) as { message?: string; fallback?: boolean }
          if (body.message) message = body.message
          fallback = body.fallback === true
        } catch {
          /* corpo não era JSON */
        }
        const offer = provider === "apicpf" && fallback
        setLookup({
          busy: false,
          ok: false,
          digits,
          offerCpfhub: offer,
          text: offer ? `${message} Se quiser, clique em "Buscar na CPFHub.io" (gasta 1 crédito).` : message,
        })
        return
      }
      const result = (await response.json()) as {
        data: CpfHubData
        provider: "apicpf" | "cpfhub"
        credits?: number
        cached?: boolean
        mapping: CpfHubMapping
        labels: CpfHubLabels
      }
      const fill = applyLookup(fields, result.data, result.mapping, result.labels)
      const names = Object.keys(fill)
      if (names.length > 0) {
        setValues((current) => ({ ...current, ...fill }))
        setCaps({})
        setConfirmEmpty(false)
      }
      const labels = names.map((name) => fields.find((f) => f.name === name)?.label ?? name)
      const source = result.provider === "apicpf" ? "apicpf.com" : "CPFHub.io"
      const credits = result.cached
        ? " (já consultado antes, sem gastar nada)"
        : result.credits !== undefined
          ? ` Créditos externos na apicpf: ${result.credits}.`
          : ""
      setLookup({
        busy: false,
        ok: true,
        digits,
        text:
          names.length > 0
            ? `Preenchido (${source}): ${labels.join(", ")}.${credits}`
            : `Achei o cadastro na ${source}, mas nenhum campo do modelo bate com os nomes de Configurações.`,
      })
    } catch {
      setLookup({ busy: false, ok: false, digits, text: "Não consegui falar com o servidor local. Ele está rodando?" })
    }
  }

  function fillClient(client: LastClient) {
    const fill = applicableClientValues(fields, client)
    setValues((current) => ({ ...current, ...fill }))
    setCaps({})
    setConfirmEmpty(false)
  }

  function discardDraft() {
    if (source) clearDraft(sourceName(source))
    const now = new Date()
    setValues(Object.fromEntries(fields.map((f) => [f.name, f.autoFill ? autoFillValue(f.autoFill, now) : ""])))
    setCaps({})
    setRestored(null)
  }

  /** Descarta a prévia atual e qualquer pedido de prévia em andamento. */
  function dropPreview() {
    previewRun.current += 1
    setPreview(null)
    setPreviewing(false)
    setPreviewError(null)
  }

  /** Pede a entrega em imagem em todo envio (prévia, download, cópia e Telegram). */
  function withRasterize(body: FormData): FormData {
    if (rasterize) body.append("rasterize", "1")
    return body
  }

  /**
   * Liga/desliga a entrega em imagem. Com a revisão aberta, a prévia é gerada de novo para mostrar exatamente
   * o que vai sair no download, na cópia e no Telegram.
   */
  function toggleRasterize(checked: boolean) {
    setRasterize(checked)
    saveRasterizeChoice(checked)
    setConfirmEmpty(false)
    setDone(null)
    setSent(null)
    if (step === 2) void showPreview()
  }

  /** Gera a prévia do PDF (a revisão a pede sozinha ao abrir). `current` são os valores já convertidos. */
  async function showPreview(current: Record<string, string> = values) {
    if (!source) return
    const run = ++previewRun.current
    setPreview(null)
    setPreviewError(null)
    setPreviewing(true)
    try {
      const body = withRasterize(sourceBody(source))
      body.append("values", JSON.stringify(current))
      if (picks.nameField !== undefined) body.append("nameField", picks.nameField ?? "")
      if (picks.cpfField !== undefined) body.append("cpfField", picks.cpfField ?? "")
      const response = await fetch("/api/generate?preview=1", { method: "POST", body })
      if (!response.ok) {
        const message = await readError(response)
        if (run === previewRun.current) setPreviewError(message)
        return
      }
      const blob = new Blob([await response.arrayBuffer()], { type: "application/pdf" })
      if (run === previewRun.current) setPreview(URL.createObjectURL(blob))
    } catch {
      if (run === previewRun.current) setPreviewError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      if (run === previewRun.current) setPreviewing(false)
    }
  }

  async function generate(mode: Mode) {
    if (!source) return
    setError(null)
    setDone(null)
    setBusy(mode === "copy" ? "copying" : "generating")
    try {
      const body = withRasterize(sourceBody(source))
      body.append("values", JSON.stringify(values))
      if (picks.nameField !== undefined) body.append("nameField", picks.nameField ?? "")
      if (picks.cpfField !== undefined) body.append("cpfField", picks.cpfField ?? "")

      if (mode === "copy") {
        // Tempo mínimo para a animação ser vista mesmo quando a cópia é rápida.
        const [response] = await Promise.all([
          fetch("/api/copy", { method: "POST", body }),
          new Promise((resolve) => setTimeout(resolve, 1200)),
        ])
        if (!response.ok) {
          setError(await readError(response))
          return
        }
        const data = (await response.json()) as { fileName: string }
        setDone({ mode, name: data.fileName, rasterized: rasterize })
        setConfirmEmpty(false)
        rememberRun()
        return
      }

      const response = await fetch("/api/generate", { method: "POST", body })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      const name = fileNameFromHeader(response.headers.get("content-disposition"))
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement("a")
      link.href = url
      link.download = name
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      setDone({ mode, name, rasterized: rasterize })
      setConfirmEmpty(false)
      rememberRun()
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setBusy(null)
    }
  }

  async function copyTelegramName() {
    setError(null)
    try {
      await navigator.clipboard.writeText(telegramText)
      setTelegramCopied(true)
      setTimeout(() => setTelegramCopied(false), 2500)
    } catch {
      setError("Não consegui copiar o texto. Selecione e copie manualmente.")
    }
  }

  async function sendToTelegram(destinationId: string) {
    if (!source) return
    setSendingId(destinationId)
    setError(null)
    setDone(null)
    setSent(null)
    setUndone(false)
    setBusy("sending")
    try {
      const body = withRasterize(sourceBody(source))
      body.append("values", JSON.stringify(values))
      if (picks.nameField !== undefined) body.append("nameField", picks.nameField ?? "")
      if (picks.cpfField !== undefined) body.append("cpfField", picks.cpfField ?? "")
      const response = await fetch(`/api/telegram?destination=${encodeURIComponent(destinationId)}`, { method: "POST", body })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      const data = (await response.json()) as { label: string; chat: string; destination: string; messageId: number }
      setSent({ ...data, rasterized: rasterize })
      rememberRun()
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setBusy(null)
      setSendingId(null)
    }
  }

  async function undoSend() {
    if (!sent) return
    setUndoing(true)
    setError(null)
    try {
      const response = await fetch("/api/telegram/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destination: sent.destination, messageId: sent.messageId }),
      })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      setUndone(true)
      setSent(null)
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setUndoing(false)
    }
  }

  function onActionClick(mode: Mode) {
    if (emptyCount > 0 && !(confirmEmpty && pendingMode === mode)) {
      setPendingMode(mode)
      setConfirmEmpty(true)
      return
    }
    void generate(mode)
  }

  const activeFolderName = source?.kind === "folder" ? source.name : null

  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_13rem_minmax(0,1fr)]">
      <aside aria-label="Modelos da pasta" className="lg:sticky lg:top-6 lg:self-start">
        <div className="rounded-lg border bg-card">
          <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
            <h2 className="text-sm font-medium">Modelos da pasta</h2>
            <Button variant="ghost" size="sm" onClick={() => void loadFolder()} disabled={busy !== null}>
              Atualizar
            </Button>
          </div>
          {folderError ? (
            <p className="px-3 py-3 text-sm text-destructive">Não consegui ler a pasta de modelos.</p>
          ) : folder === null ? (
            <p className="px-3 py-3 text-sm text-muted-foreground">Lendo a pasta…</p>
          ) : folder.templates.length === 0 ? (
            <p className="px-3 py-3 text-sm text-muted-foreground">
              Nenhum .docx na pasta ainda. Coloque arquivos em{" "}
              <span className="font-mono break-all">{folder.dir}</span> e clique em Atualizar.
            </p>
          ) : (
            <div className="max-h-[60vh] overflow-y-auto p-1.5">
              {groupTemplates(folder.templates, favorites, recents).map(({ group, items }, index, all) => (
                <section key={group} aria-label={GROUP_LABEL[group]} className={cn(index > 0 && "mt-1.5")}>
                  {all.length > 1 && (
                    <h3 className="px-2.5 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">{GROUP_LABEL[group]}</h3>
                  )}
                  <ul>
                    {items.map((template) => {
                      const favorite = favorites.includes(template.name)
                      const title = template.name.replace(/\.docx$/i, "")
                      return (
                        <li key={template.name} className="group flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={busy !== null}
                            aria-current={template.name === activeFolderName ? "true" : undefined}
                            onClick={() => void openSource({ kind: "folder", name: template.name })}
                            className={cn(
                              "min-w-0 flex-1 rounded-md px-2.5 py-2 text-left text-sm break-words transition-colors hover:bg-muted disabled:opacity-50",
                              template.name === activeFolderName && "bg-muted font-medium",
                            )}
                          >
                            {title}
                          </button>
                          <button
                            type="button"
                            aria-label={favorite ? `Tirar ${title} dos favoritos` : `Marcar ${title} como favorito`}
                            aria-pressed={favorite}
                            title={favorite ? "Tirar dos favoritos" : "Marcar como favorito"}
                            onClick={() => setFavorites(toggleFavorite(template.name))}
                            className={cn(
                              "rounded-md p-1.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                              favorite ? "text-amber-300 hover:text-amber-200" : "opacity-40 group-hover:opacity-100 focus-visible:opacity-100",
                            )}
                          >
                            <Star className={cn("size-4", favorite && "fill-current")} aria-hidden="true" />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </aside>

      <aside aria-label="Últimos clientes" className="lg:sticky lg:top-6 lg:self-start">
        <section aria-label="Últimos clientes" className="rounded-lg border bg-card">
          <div className="border-b px-3 py-2">
            <h2 className="text-sm font-medium">Últimos clientes</h2>
          </div>
          {clients.length === 0 ? (
            <p className="px-3 py-3 text-sm text-muted-foreground">
              Os clientes aparecem aqui depois que você gerar, copiar ou enviar um documento.
            </p>
          ) : (
            <>
              <ul className="max-h-[75vh] overflow-y-auto p-1.5">
                {clients.map((client) => {
                  const usable = step === 1 && Object.keys(applicableClientValues(fields, client)).length > 0
                  const document = clientDocument(client)
                  const name = client.label || document || "(sem nome)"
                  return (
                    <li key={`${client.label}|${document ?? ""}`} className="group flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={!usable}
                        onClick={() => fillClient(client)}
                        title={usable ? "Preencher o modelo com os dados deste cliente" : "Abra um modelo e vá ao preenchimento"}
                        className="min-w-0 flex-1 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted disabled:opacity-50 disabled:hover:bg-transparent"
                      >
                        <span className="block truncate font-medium">{name}</span>
                        {document && document !== name && (
                          <span className="block truncate text-xs text-muted-foreground">{document}</span>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Esquecer ${name}`}
                        title="Esquecer este cliente"
                        onClick={() => setClients(forgetClient(client))}
                        className="rounded-md p-1.5 text-muted-foreground opacity-40 outline-none group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="size-4" aria-hidden="true" />
                      </button>
                    </li>
                  )
                })}
              </ul>
              {step !== 1 && (
                <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                  Abra um modelo e vá ao preenchimento para puxar os dados de um cliente.
                </p>
              )}
            </>
          )}
        </section>
      </aside>

      <div className="min-w-0 space-y-6">
      <ol className="flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label="Etapas">
        {STEPS.map((label, index) => (
          <li
            key={label}
            aria-current={index === step ? "step" : undefined}
            className={cn(
              "flex items-center gap-2",
              index === step ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "flex size-6 items-center justify-center rounded-full border text-xs",
                index === step && "border-primary bg-primary text-primary-foreground",
                index < step && "border-primary text-primary",
              )}
            >
              {index + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertTitle>Não foi possível continuar</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {step === 0 && (
        <Card>
          <CardHeader>
            <CardTitle>1. Escolha o modelo</CardTitle>
            <CardDescription>
              Um arquivo .docx (até 20 MB) com os campos escritos entre chaves duplas, como{" "}
              {"{{nome_completo}}"}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <label
              htmlFor="modelo"
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                handleFile(e.dataTransfer.files[0])
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-12 text-center transition-colors",
                dragging ? "border-primary bg-muted" : "border-input hover:bg-muted/50",
              )}
            >
              <span className="text-sm font-medium">
                {busy === "reading" ? "Lendo o modelo…" : "Clique para escolher ou arraste o .docx aqui"}
              </span>
              <span className="text-xs text-muted-foreground">O arquivo não é salvo.</span>
              <input
                id="modelo"
                ref={inputRef}
                type="file"
                accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                disabled={busy !== null}
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
            </label>
          </CardContent>
        </Card>
      )}

      {step === 1 && (
        <Card>
          <CardHeader>
            <CardTitle>2. Preencha os campos</CardTitle>
            <CardDescription>
              {source ? sourceName(source) : ""} — {fields.length} {fields.length === 1 ? "campo" : "campos"}. Campo repetido
              no documento é preenchido uma vez só. Os botões de valores prontos são definidos em{" "}
              <Link
                href="/configuracoes"
                target="_blank"
                className="underline underline-offset-4 hover:text-foreground"
              >
                Configurações
              </Link>
              .
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault()
                setError(null)
                const converted = convertNames()
                setStep(2)
                void showPreview(converted)
              }}
            >
              {restored !== null && (
                <Alert role="status">
                  <AlertTitle>Rascunho restaurado</AlertTitle>
                  <AlertDescription>
                    Você tinha começado a preencher este modelo ({timeAgo(restored)}). Os campos digitados voltaram.
                  </AlertDescription>
                  <Button type="button" variant="outline" size="sm" className="mt-3" onClick={discardDraft}>
                    <X data-icon="inline-start" />
                    Descartar rascunho
                  </Button>
                </Alert>
              )}
              {fields.map((field, index) => {
                const id = `campo-${index}`
                const value = values[field.name] ?? ""
                const quick: ReactNode[] = []
                if (field.type === "date") {
                  quick.push(
                    <Button
                      key="data"
                      type="button"
                      variant="outline"
                      title="Data de hoje (Brasília), ex.: 13/10/2026"
                      onClick={() => setValue(field.name, brasiliaDate())}
                    >
                      Data
                    </Button>,
                    <Button
                      key="data-hora"
                      type="button"
                      variant="outline"
                      title="Data e hora agora (Brasília), ex.: 13/10/2026 18:45"
                      onClick={() => setValue(field.name, brasiliaDateTime())}
                    >
                      Data e hora
                    </Button>,
                    <Button
                      key="extenso"
                      type="button"
                      variant="outline"
                      title="Data por extenso (Brasília), ex.: 13 de Outubro de 2026"
                      onClick={() => setValue(field.name, brasiliaLongDate())}
                    >
                      Por extenso
                    </Button>,
                  )
                }
                for (const choice of presetValues(presets, field.name)) {
                  const text = masked(field, choice)
                  const selected = value === text
                  quick.push(
                    <Button
                      key={`p:${choice}`}
                      type="button"
                      variant={selected ? "secondary" : "outline"}
                      aria-pressed={selected}
                      className={cn("max-w-full", selected && "border-primary/60")}
                      onClick={() => setValue(field.name, text)}
                    >
                      <span className="truncate">{text}</span>
                    </Button>,
                  )
                }
                const cpfDigits = value.replace(/\D/g, "")
                const lookupHere = field.name === lookupField && lookup.digits === cpfDigits
                // Segunda busca: só depois de a 1ª falhar para este CPF, com outro texto e outra cor.
                const secondSearch = lookupHere && lookup.offerCpfhub === true
                if (field.name === lookupField) {
                  quick.push(
                    <Button
                      key="buscar-cpf"
                      type="button"
                      variant="outline"
                      disabled={lookup.busy}
                      className={cn(secondSearch && "border-amber-500 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25")}
                      title={
                        secondSearch
                          ? "Consulta o CPF na CPFHub.io (gasta 1 crédito se achar)"
                          : "Consulta o CPF na apicpf.com e preenche nome, data de nascimento, idade e sexo"
                      }
                      onClick={() => void lookupCpfData(field.name, secondSearch ? "cpfhub" : "apicpf")}
                    >
                      {lookup.busy ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <Search data-icon="inline-start" />}
                      {secondSearch ? "Buscar na CPFHub.io (1 crédito)" : "Buscar dados"}
                    </Button>,
                  )
                }
                const buttons = quick.length > 0 && <div className="flex flex-wrap gap-2">{quick}</div>
                return (
                  <div key={field.name} className="space-y-1.5">
                    <Label htmlFor={id}>{field.label}</Label>
                    {field.type === "textarea" ? (
                      <>
                        <Textarea
                          id={id}
                          value={value}
                          rows={3}
                          onChange={(e) => setValue(field.name, e.target.value)}
                        />
                        {buttons}
                      </>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <Input
                          id={id}
                          type="text"
                          inputMode={field.type === "text" || field.type === "date" ? undefined : "decimal"}
                          placeholder={PLACEHOLDERS[field.type]}
                          autoComplete="off"
                          className="min-w-48 flex-1"
                          value={value}
                          onChange={(e) => setValue(field.name, e.target.value)}
                          onBlur={() => formatOnBlur(field)}
                        />
                        {buttons}
                      </div>
                    )}
                    {field.name === lookupField && lookup.text && lookup.digits === value.replace(/\D/g, "") && (
                      <p
                        role={lookup.ok ? "status" : "alert"}
                        className={cn("text-sm", lookup.ok ? "text-emerald-400" : lookup.offerCpfhub ? "text-amber-300" : "text-destructive")}
                      >
                        {lookup.text}
                      </p>
                    )}
                    <p className="font-mono text-xs text-muted-foreground">{`{{${field.name}}}`}</p>
                  </div>
                )
              })}
              <div className="flex flex-wrap justify-between gap-2 pt-2">
                <Button type="button" variant="outline" onClick={reset}>
                  Trocar modelo
                </Button>
                <Button type="submit">Revisar</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {step === 2 && (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Card>
          <CardHeader>
            <CardTitle>3. Revise e gere o PDF</CardTitle>
            <CardDescription>Confira como cada campo vai sair no documento.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {emptyCount > 0 && (
              <Alert className="border-amber-500/50 text-amber-200">
                <AlertTitle>
                  {emptyCount === 1 ? "1 campo está vazio" : `${emptyCount} campos estão vazios`}
                </AlertTitle>
                <AlertDescription>Eles vão sair em branco no PDF.</AlertDescription>
              </Alert>
            )}

            <dl className="divide-y rounded-lg border">
              {review.map(({ field, text, empty, invalid }) => (
                <div key={field.name} className="grid gap-1 px-3 py-2.5 sm:grid-cols-[12rem_1fr] sm:gap-4">
                  <dt className="text-sm text-muted-foreground">{field.label}</dt>
                  <dd className="min-w-0 text-sm break-words whitespace-pre-wrap">
                    {empty ? (
                      <span className="text-amber-300">(vazio)</span>
                    ) : (
                      <>
                        {text}
                        {caps[field.name] && !caps[field.name].reverted && values[field.name] === caps[field.name].converted && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="ml-2 align-middle"
                            title={`Gerar o documento com ${caps[field.name].original}`}
                            onClick={() => revertToUppercase(field.name)}
                          >
                            RETORNAR PRA MAIÚSCULO
                          </Button>
                        )}
                        {invalid && (
                          <span className="mt-0.5 block text-xs text-amber-300">
                            Não está no formato esperado; vai sair exatamente como digitado.
                          </span>
                        )}
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>

            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ["Campo do nome do cliente", nameChoice, setNameChoice, autoPicks.client],
                  ["Campo do CPF do cliente", cpfChoice, setCpfChoice, autoPicks.cpf],
                ] as const
              ).map(([label, choice, setChoice, auto]) => (
                <div key={label} className="space-y-1.5">
                  <Label>{label} (usado no nome do arquivo)</Label>
                  <select
                    value={choice}
                    onChange={(e) => setChoice(e.target.value)}
                    className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm"
                  >
                    <option value="auto">
                      Automático{auto ? ` (${auto.label})` : " (nenhum encontrado)"}
                    </option>
                    <option value="none">Nenhum</option>
                    {fields.map((f) => (
                      <option key={f.name} value={`f:${f.name}`}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <p className="text-sm text-muted-foreground">
              Nome do arquivo: <span className="font-mono break-all text-foreground">{pdfName}</span>
            </p>

            <label className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm">
              <input
                type="checkbox"
                checked={rasterize}
                onChange={(e) => toggleRasterize(e.target.checked)}
                className="mt-0.5 size-4 accent-[var(--color-primary)]"
              />
              <span>
                Rasterizar o PDF (entregar cada página como imagem)
                <span className="block text-xs text-muted-foreground">
                  O texto deixa de ser selecionável, copiável e editável, e o Ctrl+F não encontra nada. Vale para o
                  download, a cópia e o envio pelo Telegram — a prévia ao lado mostra como vai sair. Pode levar alguns
                  segundos a mais e o arquivo costuma ficar maior.
                </span>
              </span>
            </label>

            {confirmEmpty && (
              <Alert className="border-amber-500/50" role="alertdialog">
                <AlertTitle>
                  {pendingMode === "copy" ? "Copiar" : "Gerar"} mesmo com campos vazios?
                </AlertTitle>
                <AlertDescription>
                  {emptyCount === 1 ? "Há 1 campo" : `Há ${emptyCount} campos`} em branco. Eles ficarão
                  em branco no PDF.
                </AlertDescription>
              </Alert>
            )}

            {busy === "copying" && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-4 rounded-lg border border-primary/40 bg-muted/40 px-4 py-3"
              >
                <div className="flex shrink-0 items-center gap-2 text-primary" aria-hidden="true">
                  <svg viewBox="0 0 24 24" className="copy-doc size-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
                    <path d="M7 3h7l4 4v14H7z" />
                    <path d="M14 3v4h4" />
                    <path d="M10 13h5M10 17h5" strokeLinecap="round" />
                  </svg>
                  <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
                    <rect x="5" y="4" width="14" height="17" rx="2" />
                    <path d="M9 4V3h6v1" />
                    <path d="M9 9h6" strokeLinecap="round" />
                  </svg>
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="text-sm font-medium">Copiando o PDF para a área de transferência…</p>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-border">
                    <div className="copy-bar h-full w-1/3 rounded-full bg-primary" />
                  </div>
                </div>
              </div>
            )}

            {sent && (
              <Alert role="status" className="border-primary/60">
                <AlertTitle>Enviado para o Telegram</AlertTitle>
                <AlertDescription>
                  O PDF e a mensagem foram enviados para {sent.chat} (botão {sent.label}).
                  {sent.rasterized && " O PDF foi enviado em imagem: o texto não pode ser selecionado nem editado."}
                </AlertDescription>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  disabled={undoing}
                  onClick={() => void undoSend()}
                >
                  {undoing ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <Undo2 data-icon="inline-start" />}
                  {undoing ? "Apagando…" : "Desfazer envio"}
                </Button>
              </Alert>
            )}

            {undone && (
              <Alert role="status">
                <AlertTitle>Envio desfeito</AlertTitle>
                <AlertDescription>A mensagem foi apagada do chat para todos.</AlertDescription>
              </Alert>
            )}

            {done && (
              <Alert role="status" className={cn(done.mode === "copy" && "copy-done border-primary/60")}>
                <AlertTitle>{done.mode === "copy" ? "PDF copiado" : "PDF gerado"}</AlertTitle>
                <AlertDescription>
                  {done.mode === "copy"
                    ? `${done.name} está na área de transferência. Cole com Ctrl+V (⌘V no Mac) no e-mail, WhatsApp ou pasta.`
                    : `O download de ${done.name} foi iniciado. Nada foi guardado no servidor.`}
                  {done.rasterized && " O PDF saiu em imagem: o texto não pode ser selecionado nem editado."}
                </AlertDescription>
              </Alert>
            )}

            <div className="flex flex-wrap justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => {
                    setConfirmEmpty(false)
                    dropPreview()
                    setSent(null)
                    setUndone(false)
                    setDone(null)
                    setStep(1)
                  }}
                >
                  <ArrowLeft data-icon="inline-start" />
                  Voltar e editar
                </Button>
                <Button variant="ghost" disabled={busy !== null} onClick={reset}>
                  <FilePlus2 data-icon="inline-start" />
                  Novo modelo
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy !== null}
                  title={telegramText}
                  onClick={() => void copyTelegramName()}
                >
                  {telegramCopied ? <Check data-icon="inline-start" /> : <ClipboardCopy data-icon="inline-start" />}
                  {telegramCopied ? "Copiado!" : "Copiar nome para Telegram"}
                </Button>
                {telegram?.destinations.map((destination) => (
                  <Button
                    key={destination.id}
                    className={DESTINATION_COLORS[destination.color]?.button ?? DESTINATION_COLORS.azul.button}
                    disabled={busy !== null}
                    title={`Enviar PDF e mensagem para ${destination.chat}`}
                    onClick={() => {
                      setConfirmEmpty(false)
                      void sendToTelegram(destination.id)
                    }}
                  >
                    {sendingId === destination.id ? (
                      <LoaderCircle data-icon="inline-start" className="animate-spin" />
                    ) : (
                      <Send data-icon="inline-start" />
                    )}
                    {sendingId === destination.id ? "Enviando…" : `Telegram - ${destination.label}`}
                  </Button>
                ))}
                {telegram !== null && telegram.destinations.length === 0 && (
                  <Link href="/configuracoes" className={buttonVariants({ variant: "outline" })}>
                    <Send data-icon="inline-start" />
                    {telegram.configured ? "Criar botões do Telegram" : "Configurar Telegram"}
                  </Link>
                )}
                <Button
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => onActionClick("copy")}
                >
                  {busy === "copying" ? (
                    <LoaderCircle data-icon="inline-start" className="animate-spin" />
                  ) : (
                    <Copy data-icon="inline-start" />
                  )}
                  {busy === "copying"
                    ? "Copiando…"
                    : confirmEmpty && pendingMode === "copy"
                      ? "Copiar mesmo assim"
                      : "Copiar PDF"}
                </Button>
                <Button disabled={busy !== null} onClick={() => onActionClick("download")}>
                  {busy === "generating" ? (
                    <LoaderCircle data-icon="inline-start" className="animate-spin" />
                  ) : (
                    <FileDown data-icon="inline-start" />
                  )}
                  {busy === "generating"
                    ? "Gerando PDF…"
                    : confirmEmpty && pendingMode === "download"
                      ? "Gerar mesmo assim"
                      : "Gerar PDF"}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <aside aria-label="Prévia do PDF" className="space-y-2 xl:sticky xl:top-6 xl:self-start">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <Eye className="size-4" aria-hidden="true" />
              Prévia do PDF
            </h3>
            {(preview || previewError) && (
              <Button variant="ghost" size="sm" disabled={previewing} onClick={() => void showPreview()}>
                Atualizar
              </Button>
            )}
          </div>
          {preview ? (
            <iframe
              src={preview}
              title="Prévia do PDF"
              className="h-[70vh] w-full rounded-lg border bg-white xl:h-[calc(100vh-6rem)]"
            />
          ) : (
            <div className="flex h-[40vh] w-full items-center justify-center rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground xl:h-[calc(100vh-6rem)]">
              {previewError ? (
                <div className="space-y-3">
                  <p className="text-destructive">{previewError}</p>
                  <Button variant="outline" size="sm" onClick={() => void showPreview()}>
                    Tentar de novo
                  </Button>
                </div>
              ) : (
                <span className="flex items-center gap-2">
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  Gerando a prévia…
                </span>
              )}
            </div>
          )}
        </aside>
        </div>
      )}
      </div>
    </div>
  )
}
