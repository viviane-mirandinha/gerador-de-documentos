"use client"

import { useEffect, useMemo, useState } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import type { HistoryAction, HistoryEntry } from "@/lib/history"

const ACTION_LABEL: Record<HistoryAction, string> = {
  download: "Baixado",
  copy: "Copiado",
  telegram: "Telegram",
}

const DATE = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
})

export function HistoryList() {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState("")
  const [confirmClear, setConfirmClear] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch("/api/history", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error()
        return response.json() as Promise<{ entries: HistoryEntry[] }>
      })
      .then((data) => {
        if (!cancelled) setEntries(data.entries)
      })
      .catch(() => {
        if (!cancelled) setError("Não consegui ler o histórico. O servidor local está rodando?")
      })
    return () => {
      cancelled = true
    }
  }, [])

  const visible = useMemo(() => {
    const text = filter.trim().toLocaleLowerCase("pt-BR")
    if (!entries) return []
    return entries.filter(
      (e) =>
        !text ||
        e.client.toLocaleLowerCase("pt-BR").includes(text) ||
        e.document.toLocaleLowerCase("pt-BR").includes(text) ||
        e.destination?.toLocaleLowerCase("pt-BR").includes(text),
    )
  }, [entries, filter])

  async function clear() {
    setError(null)
    try {
      const response = await fetch("/api/history", { method: "DELETE" })
      if (!response.ok) throw new Error()
      setEntries([])
      setConfirmClear(false)
    } catch {
      setError("Não consegui limpar o histórico.")
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Documentos gerados</CardTitle>
        <CardDescription>
          Guarda só data, modelo, cliente e como saiu (o PDF e os demais campos não são guardados). Mantém os últimos 500.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <Alert variant="destructive" role="alert">
            <AlertTitle>Algo deu errado</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {entries === null && !error && <p className="text-sm text-muted-foreground">Carregando…</p>}
        {entries !== null && (
          <>
            <Input
              aria-label="Filtrar histórico"
              placeholder="Filtrar por cliente, modelo ou botão do Telegram"
              autoComplete="off"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {visible.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                {entries.length === 0 ? "Nada gerado ainda." : "Nada encontrado para esse filtro."}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {visible.map((entry, index) => (
                  <li
                    key={`${entry.at}-${index}`}
                    className="grid gap-1 px-3 py-2.5 text-sm sm:grid-cols-[9rem_1fr_auto] sm:gap-4"
                  >
                    <span className="text-muted-foreground">{DATE.format(new Date(entry.at))}</span>
                    <span className="min-w-0 break-words">
                      <span className="font-medium">{entry.client || "(sem cliente)"}</span>
                      <span className="text-muted-foreground"> · {entry.document}</span>
                    </span>
                    <span className="text-muted-foreground">
                      {ACTION_LABEL[entry.action]}
                      {entry.destination ? ` - ${entry.destination}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {entries.length > 0 && (
              <div className="flex justify-end gap-2">
                {confirmClear ? (
                  <>
                    <Button variant="ghost" onClick={() => setConfirmClear(false)}>
                      Cancelar
                    </Button>
                    <Button variant="destructive" onClick={() => void clear()}>
                      Apagar tudo mesmo
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" onClick={() => setConfirmClear(true)}>
                    Limpar histórico
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
