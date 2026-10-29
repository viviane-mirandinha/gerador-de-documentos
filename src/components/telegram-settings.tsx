"use client"

import { ArrowDown, ArrowUp, Check, FlaskConical, LoaderCircle, Plus, Send, Trash2, Undo2 } from "lucide-react"
import { useEffect, useState } from "react"

import { ChatPicker } from "@/components/chat-picker"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  COLOR_KEYS,
  DESTINATION_COLORS,
  KIND_LABEL,
  MAX_DESTINATIONS,
  MAX_LABEL_LENGTH,
  parseDestinations,
  type ChatInfo,
  type Destination,
  type DestinationColor,
} from "@/lib/telegram-destinations"
import { AppError } from "@/lib/errors"
import { cn } from "@/lib/utils"

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { message?: string }
    if (data.message) return data.message
  } catch {
    /* corpo não era JSON */
  }
  return "Algo deu errado. Tente de novo."
}

function ColorPicker({
  value,
  onChange,
  name,
}: {
  value: DestinationColor
  onChange: (color: DestinationColor) => void
  name: string
}) {
  return (
    <div role="radiogroup" aria-label="Cor do botão" className="flex flex-wrap gap-2">
      {COLOR_KEYS.map((key) => {
        const color = DESTINATION_COLORS[key]
        const selected = key === value
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`${color.name} (${name || "botão"})`}
            title={color.name}
            onClick={() => onChange(key)}
            style={{ backgroundColor: color.swatch }}
            className={cn(
              "flex size-7 items-center justify-center rounded-full text-white outline-none ring-offset-2 ring-offset-card transition focus-visible:ring-2 focus-visible:ring-ring",
              selected ? "ring-2 ring-foreground/80" : "opacity-80 hover:opacity-100",
            )}
          >
            {selected && <Check className="size-3.5" aria-hidden="true" />}
          </button>
        )
      })}
    </div>
  )
}

/** Quanto o botão vai parecer na tela de revisão. */
function ButtonPreview({ label, color }: { label: string; color: DestinationColor }) {
  return (
    <span
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium",
        DESTINATION_COLORS[color].button,
      )}
    >
      <Send className="size-4" aria-hidden="true" />
      Telegram - {label.trim() || "…"}
    </span>
  )
}

/** Manda uma mensagem de teste para o chat e deixa apagá-la em seguida. */
function TestButton({ chat, label, destination }: { chat: ChatInfo; label: string; destination?: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "deleting" | "deleted">("idle")
  const [messageId, setMessageId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function call(url: string, body: unknown) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(await readError(response))
    return response
  }

  async function test() {
    setState("sending")
    setError(null)
    try {
      const response = await call("/api/telegram/test", { chat, label, destination })
      setMessageId(((await response.json()) as { messageId: number }).messageId)
      setState("sent")
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Não consegui falar com o servidor local. Ele está rodando?")
      setState("idle")
    }
  }

  async function remove() {
    if (messageId === null) return
    setState("deleting")
    setError(null)
    try {
      await call("/api/telegram/undo", { chat, messageId })
      setState("deleted")
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Não consegui falar com o servidor local. Ele está rodando?")
      setState("sent")
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={state === "sending" || state === "deleting"}
        onClick={() => void test()}
      >
        {state === "sending" ? (
          <LoaderCircle data-icon="inline-start" className="animate-spin" />
        ) : (
          <FlaskConical data-icon="inline-start" />
        )}
        {state === "sending" ? "Enviando…" : "Testar"}
      </Button>
      {state === "sent" && (
        <>
          <span role="status" className="text-xs text-muted-foreground">
            Mensagem de teste enviada.
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={() => void remove()}>
            <Undo2 data-icon="inline-start" />
            Apagar teste
          </Button>
        </>
      )}
      {state === "deleting" && <span className="text-xs text-muted-foreground">Apagando…</span>}
      {state === "deleted" && (
        <span role="status" className="text-xs text-muted-foreground">
          Mensagem de teste apagada.
        </span>
      )}
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}


/** Painel de criação: nome, cor e escolha do chat (pela lista da conta ou por @usuário/link). */
function NewDestination({
  usedColors,
  onAdd,
  onCancel,
}: {
  usedColors: DestinationColor[]
  onAdd: (destination: Destination) => void
  onCancel: () => void
}) {
  const [label, setLabel] = useState("")
  const [color, setColor] = useState<DestinationColor>(
    () => COLOR_KEYS.find((key) => !usedColors.includes(key)) ?? COLOR_KEYS[0],
  )
  const [chat, setChat] = useState<ChatInfo | null>(null)
  function pick(next: ChatInfo) {
    setChat(next)
    // Sugere o nome do botão a partir do chat, se ainda não digitaram um.
    if (!label.trim() && next.kind !== "saved") setLabel(next.title.slice(0, MAX_LABEL_LENGTH))
  }

  function add() {
    if (!chat) return
    onAdd({ id: globalThis.crypto.randomUUID(), label: label.trim(), color, chat })
  }

  return (
    <section className="space-y-4 rounded-lg border border-primary/40 bg-muted/30 p-4" aria-label="Novo destino">
      <h3 className="text-sm font-medium">Novo botão de envio</h3>

      <div className="space-y-1.5">
        <Label htmlFor="destino-nome">Nome do botão</Label>
        <Input
          id="destino-nome"
          autoComplete="off"
          maxLength={MAX_LABEL_LENGTH}
          placeholder="Ex.: João"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <p className="text-sm font-medium">Cor</p>
        <ColorPicker value={color} onChange={setColor} name={label} />
      </div>

      <ChatPicker chat={chat} onPick={pick} />


      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <ButtonPreview label={label} color={color} />
          {chat && <TestButton key={chat.id} chat={chat} label={label} />}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="button" disabled={!chat || !label.trim()} onClick={add}>
            <Plus data-icon="inline-start" />
            Adicionar
          </Button>
        </div>
      </div>
    </section>
  )
}

export function TelegramSettings() {
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [rows, setRows] = useState<Destination[]>([])
  const [saved, setSaved] = useState<Destination[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [adding, setAdding] = useState(false)

  const dirty = JSON.stringify(rows) !== JSON.stringify(saved)

  useEffect(() => {
    let cancelled = false
    fetch("/api/telegram/destinations", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response))
        return (await response.json()) as { configured: boolean; destinations: Destination[] }
      })
      .then((data) => {
        if (cancelled) return
        setConfigured(data.configured)
        setSaved(data.destinations)
        setRows(data.destinations)
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error && e.message ? e.message : "Não consegui ler os destinos.")
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Avisa antes de sair da página com alterações não salvas.
  useEffect(() => {
    if (!dirty) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  function update(change: (current: Destination[]) => Destination[]) {
    setRows(change)
    setError(null)
    setJustSaved(false)
  }

  function move(index: number, delta: -1 | 1) {
    update((list) => {
      const target = index + delta
      if (target < 0 || target >= list.length) return list
      const next = [...list]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  async function save() {
    let destinations: Destination[]
    try {
      destinations = parseDestinations(rows)
    } catch (e) {
      setError(e instanceof AppError ? e.message : "Confira os destinos e tente de novo.")
      return
    }
    setBusy(true)
    setError(null)
    try {
      const response = await fetch("/api/telegram/destinations", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destinations }),
      })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      const data = (await response.json()) as { destinations: Destination[] }
      setSaved(data.destinations)
      setRows(data.destinations)
      setJustSaved(true)
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Envio para o Telegram</CardTitle>
        <CardDescription>
          Cada destino vira um botão na tela de revisão, como <span className="font-medium">Telegram - João</span>. O
          clique envia o PDF e a mensagem (documento - cliente) numa única mensagem, com a sua conta, para o chat daquele
          botão.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loadError ? (
          <Alert variant="destructive" role="alert">
            <AlertTitle>Não consegui abrir os destinos</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : configured === null ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : !configured ? (
          <Alert>
            <AlertTitle>Falta entrar na sua conta do Telegram</AlertTitle>
            <AlertDescription>
              Rode <span className="font-mono">pnpm telegram</span> no terminal (login com telefone e código). Depois
              volte aqui e recarregue a página para criar os botões.
            </AlertDescription>
          </Alert>
        ) : (
          <>
            {rows.length === 0 && !adding && (
              <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                Nenhum destino ainda. Clique em <span className="font-medium">Adicionar destino</span>.
              </p>
            )}

            {rows.length > 0 && (
              <ul className="space-y-2">
                {rows.map((row, index) => (
                  <li key={row.id} className="space-y-3 rounded-lg border p-3">
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="min-w-40 flex-1 space-y-1.5">
                        <Label htmlFor={`nome-${row.id}`}>Nome do botão</Label>
                        <Input
                          id={`nome-${row.id}`}
                          autoComplete="off"
                          maxLength={MAX_LABEL_LENGTH}
                          value={row.label}
                          onChange={(e) =>
                            update((list) => list.map((r) => (r.id === row.id ? { ...r, label: e.target.value } : r)))
                          }
                        />
                      </div>
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="Subir"
                          title="Subir"
                          disabled={index === 0}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="Descer"
                          title="Descer"
                          disabled={index === rows.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown />
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          onClick={() => update((list) => list.filter((r) => r.id !== row.id))}
                        >
                          <Trash2 data-icon="inline-start" />
                          Remover
                        </Button>
                      </div>
                    </div>
                    <ColorPicker
                      value={row.color}
                      name={row.label}
                      onChange={(color) => update((list) => list.map((r) => (r.id === row.id ? { ...r, color } : r)))}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <ButtonPreview label={row.label} color={row.color} />
                        <TestButton chat={row.chat} label={row.label} destination={row.id} />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Envia para <span className="font-medium text-foreground">{row.chat.title}</span> (
                        {KIND_LABEL[row.chat.kind]}
                        {row.chat.username ? `, @${row.chat.username}` : ""})
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {adding && (
              <NewDestination
                usedColors={rows.map((r) => r.color)}
                onCancel={() => setAdding(false)}
                onAdd={(destination) => {
                  update((list) => [...list, destination])
                  setAdding(false)
                }}
              />
            )}

            {error && (
              <Alert variant="destructive" role="alert">
                <AlertTitle>Não foi possível salvar</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {justSaved && !dirty && (
              <Alert role="status">
                <AlertTitle>Destinos salvos</AlertTitle>
                <AlertDescription>Os botões já aparecem na tela de revisão.</AlertDescription>
              </Alert>
            )}

            <div className="flex flex-wrap justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy || adding || rows.length >= MAX_DESTINATIONS}
                onClick={() => setAdding(true)}
              >
                <Plus data-icon="inline-start" />
                Adicionar destino
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy || !dirty}
                  onClick={() => {
                    setRows(saved)
                    setError(null)
                  }}
                >
                  Descartar alterações
                </Button>
                <Button type="button" disabled={busy || !dirty} onClick={() => void save()}>
                  {busy ? "Salvando…" : "Salvar"}
                </Button>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
