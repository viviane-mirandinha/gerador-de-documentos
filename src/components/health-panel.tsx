"use client"

import { CircleAlert, CircleCheck, LoaderCircle, TriangleAlert } from "lucide-react"
import { useEffect, useState } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { HealthCheck, HealthStatus } from "@/lib/health"
import { cn } from "@/lib/utils"

const STYLE: Record<HealthStatus, { icon: typeof CircleCheck; color: string; label: string }> = {
  ok: { icon: CircleCheck, color: "text-emerald-400", label: "Tudo certo" },
  warn: { icon: TriangleAlert, color: "text-amber-300", label: "Atenção" },
  error: { icon: CircleAlert, color: "text-destructive", label: "Problema" },
}

function CheckRow({ check, action }: { check: HealthCheck; action?: React.ReactNode }) {
  const { icon: Icon, color, label } = STYLE[check.status]
  return (
    <li className="space-y-1.5 px-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <Icon className={cn("mt-0.5 size-5 shrink-0", color)} aria-label={label} />
          <div className="min-w-0">
            <p className="text-sm font-medium">{check.title}</p>
            <p className="text-sm break-words text-muted-foreground">{check.summary}</p>
          </div>
        </div>
        {action}
      </div>
      {check.detail && (
        <p className="ml-7 text-sm break-words">
          <span className="font-medium">{check.status === "error" ? "O que aconteceu: " : "Detalhes: "}</span>
          {check.detail}
        </p>
      )}
      {check.fix && (
        <p className="ml-7 text-sm break-words">
          <span className="font-medium">Como resolver: </span>
          {check.fix}
        </p>
      )}
    </li>
  )
}

async function fetchChecks(): Promise<HealthCheck[]> {
  const response = await fetch("/api/saude", { cache: "no-store" })
  if (!response.ok) throw new Error()
  return ((await response.json()) as { checks: HealthCheck[] }).checks
}

export function HealthPanel() {
  const [checks, setChecks] = useState<HealthCheck[] | null>(null)
  const [deep, setDeep] = useState<Partial<Record<"pdf" | "telegram", HealthCheck>>>({})
  const [running, setRunning] = useState<"pdf" | "telegram" | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function reload() {
    setError(null)
    try {
      setChecks(await fetchChecks())
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    }
  }

  useEffect(() => {
    let cancelled = false
    fetchChecks()
      .then((list) => {
        if (!cancelled) setChecks(list)
      })
      .catch(() => {
        if (!cancelled) setError("Não consegui falar com o servidor local. Ele está rodando?")
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function run(check: "pdf" | "telegram") {
    setRunning(check)
    setError(null)
    try {
      const response = await fetch("/api/saude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ check }),
      })
      if (!response.ok) throw new Error()
      const data = (await response.json()) as { check: HealthCheck }
      setDeep((current) => ({ ...current, [check]: data.check }))
    } catch {
      setError("A verificação não terminou. O servidor local está rodando?")
    } finally {
      setRunning(null)
    }
  }

  const button = (check: "pdf" | "telegram", text: string) => (
    <Button variant="outline" size="sm" disabled={running !== null} onClick={() => void run(check)}>
      {running === check && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
      {running === check ? "Testando…" : text}
    </Button>
  )

  const problems = checks?.filter((c) => c.status === "error").length ?? 0

  return (
    <Card>
      <CardHeader>
        <CardTitle>Verificações</CardTitle>
        <CardDescription>
          Confere se tudo o que o programa precisa está funcionando e, se algo falhar, explica o motivo e como resolver.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <Alert variant="destructive" role="alert">
            <AlertTitle>Algo deu errado</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {checks === null && !error && <p className="text-sm text-muted-foreground">Verificando…</p>}
        {checks !== null && (
          <>
            <p role="status" className="text-sm">
              {problems === 0 ? "Nenhum problema encontrado nas verificações rápidas." : `${problems} problema(s) encontrado(s).`}
            </p>
            <ul className="divide-y rounded-lg border">
              {checks.map((check) => (
                <div key={check.id}>
                  <CheckRow
                    check={check}
                    action={
                      check.id === "pdf"
                        ? button("pdf", "Testar conversão")
                        : check.id === "telegram"
                          ? button("telegram", "Verificar Telegram")
                          : undefined
                    }
                  />
                  {(check.id === "pdf" || check.id === "telegram") && deep[check.id] && (
                    <ul className="border-t bg-muted/30">
                      <CheckRow check={deep[check.id]!} />
                    </ul>
                  )}
                </div>
              ))}
            </ul>
            <div className="flex justify-end">
              <Button variant="ghost" onClick={() => void reload()} disabled={running !== null}>
                Verificar de novo
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
