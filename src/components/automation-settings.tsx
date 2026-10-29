"use client"

import { CircleAlert, CircleCheck, LoaderCircle, Radio } from "lucide-react"
import { useEffect, useState } from "react"

import { ChatPicker } from "@/components/chat-picker"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { AutomationConfig } from "@/lib/automation-config"
import { DEFAULT_AGENT, MAX_AGENT_LENGTH } from "@/lib/automation-shared"
import type { AutomationEvent, AutomationStatus } from "@/lib/automation"
import { KIND_LABEL, type ChatInfo } from "@/lib/telegram-destinations"
import { cn } from "@/lib/utils"

interface Snapshot {
  configured: boolean
  config: AutomationConfig
  status: AutomationStatus
  detail?: string
  events: AutomationEvent[]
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

const STATUS_TEXT: Record<AutomationStatus, string> = {
  off: "Desligado",
  connecting: "Conectando ao Telegram…",
  listening: "Ligado e escutando",
  error: "Com problema",
}

const TIME = new Intl.DateTimeFormat("pt-BR", { timeStyle: "short", dateStyle: "short", timeZone: "America/Sao_Paulo" })

export function AutomationSettings() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [templates, setTemplates] = useState<string[]>([])
  const [chat, setChat] = useState<ChatInfo | null>(null)
  const [agent, setAgent] = useState(DEFAULT_AGENT)
  const [template, setTemplate] = useState("")
  const [enabled, setEnabled] = useState(false)
  const [changing, setChanging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [justSaved, setJustSaved] = useState(false)

  // Lê a configuração e a lista de modelos ao abrir; depois só atualiza o estado da escuta (a cada 5 s).
  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetch("/api/telegram/automation", { cache: "no-store" }).then(async (r) => {
        if (!r.ok) throw new Error(await readError(r))
        return (await r.json()) as Snapshot
      }),
      fetch("/api/templates", { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<{ templates: { name: string }[] }>) : { templates: [] }))
        .catch(() => ({ templates: [] })),
    ])
      .then(([data, list]) => {
        if (cancelled) return
        setSnapshot(data)
        setChat(data.config.chat)
        setAgent(data.config.agent)
        setTemplate(data.config.template)
        setEnabled(data.config.enabled)
        setTemplates(list.templates.map((t) => t.name))
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error && e.message ? e.message : "Não consegui ler a configuração.")
      })

    const timer = setInterval(() => {
      fetch("/api/telegram/automation", { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<Snapshot>) : null))
        .then((data) => {
          if (!cancelled && data) setSnapshot((current) => (current ? { ...current, ...data, config: current.config } : data))
        })
        .catch(() => undefined)
    }, 5000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  async function save() {
    setBusy(true)
    setError(null)
    setJustSaved(false)
    try {
      const response = await fetch("/api/telegram/automation", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled, chat, agent, template }),
      })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      const data = (await response.json()) as Snapshot
      setSnapshot(data)
      setChat(data.config.chat)
      setChanging(false)
      setJustSaved(true)
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setBusy(false)
    }
  }

  const status = snapshot?.status ?? "off"
  const StatusIcon = status === "listening" ? CircleCheck : status === "error" ? CircleAlert : status === "connecting" ? LoaderCircle : Radio

  return (
    <Card>
      <CardHeader>
        <CardTitle>Documento automático</CardTitle>
        <CardDescription>
          Escolha um chat. Quando nele aparecer a palavra <span className="font-medium">termo</span> ou{" "}
          <span className="font-medium">confidencialidade</span> junto com o nome e o CPF do cliente, o app gera o PDF e o
          envia nesse mesmo chat, com a mensagem{" "}
          <span className="font-mono">modelo - cliente - agente</span>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loadError ? (
          <Alert variant="destructive" role="alert">
            <AlertTitle>Não consegui abrir a configuração</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : snapshot === null ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : !snapshot.configured ? (
          <Alert>
            <AlertTitle>Falta entrar na sua conta do Telegram</AlertTitle>
            <AlertDescription>
              Rode <span className="font-mono">pnpm telegram</span> no terminal e volte aqui.
            </AlertDescription>
          </Alert>
        ) : (
          <>
            <div
              role="status"
              className={cn(
                "flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm",
                status === "listening" && "border-emerald-500/40",
                status === "error" && "border-destructive/50",
              )}
            >
              <StatusIcon
                className={cn(
                  "mt-0.5 size-5 shrink-0",
                  status === "listening" && "text-emerald-400",
                  status === "error" && "text-destructive",
                  status === "connecting" && "animate-spin",
                  status === "off" && "text-muted-foreground",
                )}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="font-medium">{STATUS_TEXT[status]}</p>
                {snapshot.detail && <p className="break-words text-muted-foreground">{snapshot.detail}</p>}
              </div>
            </div>

            <div className="space-y-2">
              {chat && !changing ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5">
                  <p className="text-sm">
                    Chat: <span className="font-medium">{chat.title}</span>{" "}
                    <span className="text-muted-foreground">({KIND_LABEL[chat.kind]})</span>
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={() => setChanging(true)}>
                    Trocar chat
                  </Button>
                </div>
              ) : (
                <ChatPicker
                  chat={chat}
                  onPick={(picked) => {
                    setChat(picked)
                    setJustSaved(false)
                  }}
                />
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="auto-agente">Nome do agente</Label>
                <Input
                  id="auto-agente"
                  autoComplete="off"
                  maxLength={MAX_AGENT_LENGTH}
                  value={agent}
                  onChange={(e) => {
                    setAgent(e.target.value)
                    setJustSaved(false)
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="auto-modelo">Modelo do documento</Label>
                <select
                  id="auto-modelo"
                  value={template}
                  onChange={(e) => {
                    setTemplate(e.target.value)
                    setJustSaved(false)
                  }}
                  className="h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {!templates.includes(template) && <option value={template}>{template || "(escolha)"}</option>}
                  {templates.map((name) => (
                    <option key={name} value={name}>
                      {name.replace(/\.docx$/i, "")}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => {
                  setEnabled(e.target.checked)
                  setJustSaved(false)
                }}
                className="size-4 accent-[var(--color-primary)]"
              />
              Ligar o documento automático
            </label>

            {error && (
              <Alert variant="destructive" role="alert">
                <AlertTitle>Não foi possível salvar</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {justSaved && !error && (
              <Alert role="status">
                <AlertTitle>Configuração salva</AlertTitle>
                <AlertDescription>
                  {enabled ? "A escuta foi religada com essas opções." : "O documento automático está desligado."}
                </AlertDescription>
              </Alert>
            )}

            <div className="flex justify-end">
              <Button type="button" disabled={busy} onClick={() => void save()}>
                {busy && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
                {busy ? "Salvando…" : "Salvar"}
              </Button>
            </div>

            <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
              <p className="font-medium">Como a mensagem deve vir</p>
              <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-muted-foreground">{`NAME: Nome do Cliente
CPF: 00000000000
Termo`}</pre>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                <li>A palavra pode estar em qualquer lugar, e em outra mensagem até 1 minuto antes ou depois.</li>
                <li>
                  Se o <span className="font-mono">NOTE</span> tiver o mesmo primeiro nome e um nome mais completo, ele é usado.
                </li>
                <li>
                  Se logo depois vier só o nome <span className="font-medium">Patrícia Costa Ferreira</span>, o documento
                  é refeito com esse agente e o anterior é apagado do chat.
                </li>
                <li>Nome todo em maiúsculas vira &ldquo;Nome Próprio&rdquo;. O CPF precisa ser válido.</li>
                <li>Se faltar algo, nada é gerado e o motivo chega nas suas Mensagens salvas.</li>
                <li>Só vale enquanto o app está aberto. Para testar, escolha &ldquo;Mensagens salvas&rdquo; e escreva para você.</li>
              </ul>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">Últimos acontecimentos</p>
              {snapshot.events.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nada ainda.</p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {snapshot.events.map((event, index) => (
                    <li key={`${event.at}-${index}`} className="grid gap-1 px-3 py-2 text-sm sm:grid-cols-[9rem_1fr] sm:gap-4">
                      <span className="text-muted-foreground">{TIME.format(new Date(event.at))}</span>
                      <span
                        className={cn(
                          "break-words",
                          event.level === "error" && "text-destructive",
                          event.level === "warn" && "text-amber-300",
                        )}
                      >
                        {event.text}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
