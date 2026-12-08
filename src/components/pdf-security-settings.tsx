"use client"

import { useEffect, useState } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { AppError } from "@/lib/errors"
import {
  generateOwnerPassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  parsePdfSecurity,
  type PdfSecurityConfig,
} from "@/lib/pdf-security-policy"
import { cn } from "@/lib/utils"

interface QpdfStatus {
  found: boolean
  path?: string
}

interface Snapshot {
  config: PdfSecurityConfig
  qpdf: QpdfStatus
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

export function PdfSecuritySettings() {
  const [saved, setSaved] = useState<PdfSecurityConfig | null>(null)
  const [draft, setDraft] = useState<PdfSecurityConfig | null>(null)
  const [qpdf, setQpdf] = useState<QpdfStatus | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [show, setShow] = useState(false)

  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved)

  useEffect(() => {
    let cancelled = false
    fetch("/api/security", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response))
        return (await response.json()) as Snapshot
      })
      .then((data) => {
        if (cancelled) return
        setSaved(data.config)
        setDraft(data.config)
        setQpdf(data.qpdf)
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoadError(e instanceof Error && e.message ? e.message : "Não consegui ler as configurações.")
        }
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

  function update(change: Partial<PdfSecurityConfig>) {
    setDraft((current) => (current ? { ...current, ...change } : current))
    setError(null)
    setJustSaved(false)
  }

  function toggleEnabled(enabled: boolean) {
    // Ligando sem senha de dono? Sorteia uma na hora, para não travar o salvamento.
    const needsPassword = enabled && draft !== null && draft.ownerPassword.length < MIN_PASSWORD_LENGTH
    update(needsPassword ? { enabled, ownerPassword: generateOwnerPassword() } : { enabled })
  }

  async function save() {
    if (!draft) return
    let config: PdfSecurityConfig
    try {
      config = parsePdfSecurity(draft)
    } catch (e) {
      setError(e instanceof AppError ? e.message : "Confira os campos e tente de novo.")
      return
    }
    setBusy(true)
    setError(null)
    try {
      const response = await fetch("/api/security", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config }),
      })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      const data = (await response.json()) as Snapshot
      setSaved(data.config)
      setDraft(data.config)
      setQpdf(data.qpdf)
      setJustSaved(true)
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setBusy(false)
    }
  }

  const active = draft?.enabled ?? false
  const blocked = active && qpdf !== null && !qpdf.found

  return (
    <Card>
      <CardHeader>
        <CardTitle>Proteção do PDF</CardTitle>
        <CardDescription>
          Todo PDF gerado — na prévia, no download, na cópia e no Telegram — sai com senha de dono: abre e
          imprime normalmente, mas ninguém edita o texto, copia o conteúdo ou anota por cima. Quem aplica isso é o{" "}
          <span className="font-mono">qpdf</span>, um programa à parte.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loadError ? (
          <Alert variant="destructive" role="alert">
            <AlertTitle>Não consegui abrir as configurações</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : draft === null ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <>
            {qpdf && (
              <div
                className={cn(
                  "rounded-lg border px-3 py-2.5 text-sm",
                  qpdf.found && "border-emerald-500/40",
                  !qpdf.found && active && "border-destructive/50",
                )}
              >
                {qpdf.found ? (
                  <p>
                    <span className="font-medium">qpdf encontrado.</span>{" "}
                    <span className="break-all font-mono text-xs text-muted-foreground">{qpdf.path}</span>
                  </p>
                ) : (
                  <p className="break-words">
                    <span className="font-medium">qpdf não encontrado.</span>{" "}
                    {active
                      ? "Com a proteção ligada, os PDFs não serão gerados até instalá-lo."
                      : "Sem ele não dá para ligar a proteção."}{" "}
                    Instale com <span className="font-mono">winget install QPDF.QPDF</span> (Windows),{" "}
                    <span className="font-mono">brew install qpdf</span> (macOS) ou{" "}
                    <span className="font-mono">sudo apt install qpdf</span> (Linux) e abra o programa de novo.
                  </p>
                )}
              </div>
            )}

            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) => toggleEnabled(e.target.checked)}
                className="mt-0.5 size-4 accent-[var(--color-primary)]"
              />
              <span>
                Deixar os PDFs sem edição (senha de dono)
                <span className="block text-xs text-muted-foreground">
                  Desligada, o PDF sai exatamente como o Word/LibreOffice gerou.
                </span>
              </span>
            </label>

            <div className="space-y-1.5">
              <Label htmlFor="seguranca-senha-dono">Senha de dono</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="seguranca-senha-dono"
                  type={show ? "text" : "password"}
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-48 flex-1 font-mono"
                  maxLength={MAX_PASSWORD_LENGTH}
                  value={draft.ownerPassword}
                  onChange={(e) => update({ ownerPassword: e.target.value })}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => update({ ownerPassword: generateOwnerPassword() })}
                >
                  Sortear outra
                </Button>
                <Button type="button" variant="ghost" onClick={() => setShow((current) => !current)}>
                  {show ? "Ocultar" : "Mostrar"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Só esta senha libera editar, copiar ou anotar o PDF. Ela fica salva em{" "}
                <span className="font-mono">config/seguranca-pdf.json</span> — anote-a se um dia precisar mexer num
                PDF gerado. Mínimo de {MIN_PASSWORD_LENGTH} caracteres.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="seguranca-senha-abertura">Senha para abrir (opcional)</Label>
              <Input
                id="seguranca-senha-abertura"
                type={show ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                maxLength={MAX_PASSWORD_LENGTH}
                placeholder="Em branco: o PDF abre sem pedir senha"
                value={draft.userPassword}
                onChange={(e) => update({ userPassword: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                Preenchida, quem receber o PDF precisará digitá-la para abrir. Precisa ser diferente da senha de
                dono.
              </p>
            </div>

            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={draft.allowPrinting}
                onChange={(e) => update({ allowPrinting: e.target.checked })}
                className="mt-0.5 size-4 accent-[var(--color-primary)]"
              />
              <span>
                Permitir imprimir
                <span className="block text-xs text-muted-foreground">
                  Desmarcado, o PDF abre e é lido na tela, mas a impressão fica bloqueada.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={draft.flatten}
                onChange={(e) => update({ flatten: e.target.checked })}
                className="mt-0.5 size-4 accent-[var(--color-primary)]"
              />
              <span>
                Achatar anotações e campos
                <span className="block text-xs text-muted-foreground">
                  Transforma comentários, campos de formulário e assinaturas em desenho fixo na página: não dá para
                  alterar o conteúdo deles depois.
                </span>
              </span>
            </label>

            {blocked && (
              <Alert role="alert">
                <AlertTitle>Falta instalar o qpdf</AlertTitle>
                <AlertDescription>
                  Com a proteção ligada, os PDFs só são gerados com o qpdf instalado. Instale (veja acima) ou
                  desmarque a proteção.
                </AlertDescription>
              </Alert>
            )}
            {error && (
              <Alert variant="destructive" role="alert">
                <AlertTitle>Não foi possível salvar</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {justSaved && !dirty && (
              <Alert role="status">
                <AlertTitle>Configuração salva</AlertTitle>
                <AlertDescription>
                  {draft.enabled
                    ? "Os próximos PDFs já saem com a nova proteção."
                    : "Os próximos PDFs saem sem proteção."}
                </AlertDescription>
              </Alert>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={busy || !dirty}
                onClick={() => {
                  setDraft(saved)
                  setError(null)
                }}
              >
                Descartar alterações
              </Button>
              <Button type="button" disabled={busy || !dirty} onClick={() => void save()}>
                {busy ? "Salvando…" : "Salvar"}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
