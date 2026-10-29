"use client"

import { Check, LoaderCircle, Search } from "lucide-react"
import { useMemo, useState } from "react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { KIND_LABEL, type ChatInfo } from "@/lib/telegram-destinations"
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

const KIND_ORDER: Record<ChatInfo["kind"], number> = { saved: 0, user: 1, group: 2, channel: 3 }

/** Escolha de um chat: pela lista da conta (id exato, o mais seguro) ou por @usuário/link de chat público. */
export function ChatPicker({ chat, onPick }: { chat: ChatInfo | null; onPick: (chat: ChatInfo) => void }) {
  const [mode, setMode] = useState<"list" | "username">("list")
  const [chats, setChats] = useState<ChatInfo[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [filter, setFilter] = useState("")
  const [query, setQuery] = useState("")
  const [error, setError] = useState<string | null>(null)

  const visible = useMemo(() => {
    if (!chats) return []
    const text = filter.trim().toLocaleLowerCase("pt-BR")
    return chats
      .filter((c) => !text || c.title.toLocaleLowerCase("pt-BR").includes(text) || c.username?.toLowerCase().includes(text))
      .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
  }, [chats, filter])

  function pick(next: ChatInfo) {
    setError(null)
    onPick(next)
  }

  async function loadChats() {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/telegram/chats", { cache: "no-store" })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      setChats(((await response.json()) as { chats: ChatInfo[] }).chats)
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setLoading(false)
    }
  }

  async function findByUsername() {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/telegram/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      pick(((await response.json()) as { chat: ChatInfo }).chat)
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Chat</p>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant={mode === "list" ? "default" : "outline"} onClick={() => setMode("list")}>
          Escolher da minha lista
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode === "username" ? "default" : "outline"}
          onClick={() => setMode("username")}
        >
          Por @usuário ou link
        </Button>
      </div>

      {mode === "list" ? (
        <div className="space-y-2">
          {chats === null ? (
            <>
              <p className="text-sm text-muted-foreground">
                Lista os seus chats recentes (pessoas, grupos e canais) direto da sua conta. É a forma mais segura:
                você escolhe pelo nome e o app guarda o chat exato, sem risco de confundir dois com o mesmo nome.
              </p>
              <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void loadChats()}>
                {loading ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <Search data-icon="inline-start" />}
                {loading ? "Carregando…" : "Carregar meus chats"}
              </Button>
            </>
          ) : (
            <>
              <Input
                aria-label="Filtrar chats"
                placeholder="Filtrar por nome ou @usuário"
                autoComplete="off"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <ul role="listbox" aria-label="Chats" className="max-h-64 overflow-y-auto rounded-lg border bg-card">
                {visible.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">Nenhum chat encontrado.</li>}
                {visible.map((c) => {
                  const selected = chat?.id === c.id
                  return (
                    <li key={c.id} role="option" aria-selected={selected}>
                      <button
                        type="button"
                        onClick={() => pick(c)}
                        className={cn(
                          "flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted/60",
                          selected && "bg-muted",
                        )}
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{c.title}</span>
                          {c.username && <span className="block truncate text-xs text-muted-foreground">@{c.username}</span>}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                          {KIND_LABEL[c.kind]}
                          {selected && <Check className="size-4 text-primary" aria-hidden="true" />}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Para chats públicos (com @usuário). Aceita <span className="font-mono">@nome</span> ou{" "}
            <span className="font-mono">t.me/nome</span>. Links de convite privados não funcionam: use a lista.
          </p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (query.trim()) void findByUsername()
            }}
          >
            <Input
              aria-label="@usuário ou link"
              placeholder="@nomedogrupo"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button type="submit" variant="outline" disabled={loading || !query.trim()}>
              {loading ? "Buscando…" : "Buscar"}
            </Button>
          </form>
        </div>
      )}

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {chat && (
        <p className="text-sm">
          Chat escolhido: <span className="font-medium">{chat.title}</span>{" "}
          <span className="text-muted-foreground">({KIND_LABEL[chat.kind]})</span>
        </p>
      )}
    </div>
  )
}
