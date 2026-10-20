"use client"

import { useEffect, useRef, useState } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { AppError } from "@/lib/errors"
import { cleanFieldCode, MAX_PRESETS, MAX_VALUES, parsePresets, type Preset } from "@/lib/presets"

interface Row {
  key: number
  field: string
  values: { key: number; text: string }[]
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

export function PresetsSettings() {
  const nextKey = useRef(0)
  const newKey = () => nextKey.current++
  // Caixa recém-criada que deve receber o cursor (valor novo ou código de campo novo).
  const focusKey = useRef<number | null>(null)
  const focusIfNew = (key: number) => (el: HTMLInputElement | null) => {
    if (el && focusKey.current === key) {
      focusKey.current = null
      el.focus()
    }
  }
  const [rows, setRows] = useState<Row[] | null>(null)
  const [saved, setSaved] = useState<Preset[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [justSaved, setJustSaved] = useState(false)

  function toRows(presets: Preset[]): Row[] {
    return presets.map((p) => ({
      key: newKey(),
      field: p.field,
      values: p.values.map((text) => ({ key: newKey(), text })),
    }))
  }

  function toPresets(list: Row[]): Preset[] {
    return list.map((r) => ({ field: r.field, values: r.values.map((v) => v.text) }))
  }

  const dirty = rows !== null && JSON.stringify(toPresets(rows)) !== JSON.stringify(saved)

  useEffect(() => {
    let cancelled = false
    fetch("/api/presets", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response))
        return (await response.json()) as { presets: Preset[] }
      })
      .then((data) => {
        if (cancelled) return
        setSaved(data.presets)
        setRows(toRows(data.presets))
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoadError(e instanceof Error && e.message ? e.message : "Não consegui ler as configurações.")
        }
      })
    return () => {
      cancelled = true
    }
    // toRows só usa a ref de chaves; carregar uma vez ao abrir a página.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  function update(change: (current: Row[]) => Row[]) {
    setRows((current) => (current ? change(current) : current))
    setError(null)
    setJustSaved(false)
  }

  function setField(rowKey: number, field: string) {
    update((list) => list.map((r) => (r.key === rowKey ? { ...r, field } : r)))
  }

  function setText(rowKey: number, valueKey: number, text: string) {
    update((list) =>
      list.map((r) =>
        r.key === rowKey
          ? { ...r, values: r.values.map((v) => (v.key === valueKey ? { ...v, text } : v)) }
          : r,
      ),
    )
  }

  function addValue(rowKey: number) {
    const key = newKey()
    focusKey.current = key
    update((list) =>
      list.map((r) => (r.key === rowKey ? { ...r, values: [...r.values, { key, text: "" }] } : r)),
    )
  }

  function removeValue(rowKey: number, valueKey: number) {
    update((list) =>
      list.map((r) => (r.key === rowKey ? { ...r, values: r.values.filter((v) => v.key !== valueKey) } : r)),
    )
  }

  function moveValue(rowKey: number, index: number, delta: -1 | 1) {
    update((list) =>
      list.map((r) => {
        if (r.key !== rowKey) return r
        const values = [...r.values]
        const target = index + delta
        if (target < 0 || target >= values.length) return r
        ;[values[index], values[target]] = [values[target], values[index]]
        return { ...r, values }
      }),
    )
  }

  function addRow() {
    const key = newKey()
    focusKey.current = key
    update((list) => [...list, { key, field: "", values: [{ key: newKey(), text: "" }] }])
  }

  function removeRow(rowKey: number) {
    update((list) => list.filter((r) => r.key !== rowKey))
  }

  async function save() {
    if (!rows) return
    let presets: Preset[]
    try {
      presets = parsePresets(toPresets(rows))
    } catch (e) {
      setError(e instanceof AppError ? e.message : "Confira os campos e tente de novo.")
      return
    }
    setBusy(true)
    setError(null)
    try {
      const response = await fetch("/api/presets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presets }),
      })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      const data = (await response.json()) as { presets: Preset[] }
      setSaved(data.presets)
      setRows(toRows(data.presets))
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
        <CardTitle>Valores predefinidos</CardTitle>
        <CardDescription>
          Para cada código de campo (o nome entre chaves no modelo, como {"{{nome_agente}}"}), cadastre os
          valores que viram botões de preenchimento rápido ao lado do campo. O campo continua aceitando
          qualquer outro valor digitado.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loadError ? (
          <Alert variant="destructive" role="alert">
            <AlertTitle>Não consegui abrir as configurações</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : rows === null ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <>
            {rows.length === 0 && (
              <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                Nenhum valor predefinido ainda. Clique em <span className="font-medium">Adicionar campo</span>.
              </p>
            )}

            {rows.map((row, rowIndex) => {
              const fieldId = `codigo-${row.key}`
              const code = cleanFieldCode(row.field)
              return (
                <section key={row.key} className="space-y-3 rounded-lg border p-4" aria-label={code || `Campo ${rowIndex + 1}`}>
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-48 flex-1 space-y-1.5">
                      <Label htmlFor={fieldId}>Código do campo</Label>
                      <Input
                        id={fieldId}
                        ref={focusIfNew(row.key)}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="nome_agente"
                        className="font-mono"
                        value={row.field}
                        onChange={(e) => setField(row.key, e.target.value)}
                      />
                    </div>
                    <Button type="button" variant="destructive" onClick={() => removeRow(row.key)}>
                      Remover campo
                    </Button>
                  </div>
                  <p className="font-mono text-xs text-muted-foreground">
                    No modelo: {code ? `{{${code}}}` : "{{…}}"}
                  </p>

                  <div className="space-y-2">
                    <p className="text-sm font-medium">Valores (um botão para cada, nesta ordem)</p>
                    {row.values.map((value, index) => (
                      <div key={value.key} className="flex flex-wrap gap-2">
                        <Input
                          ref={focusIfNew(value.key)}
                          aria-label={`Valor ${index + 1} de ${code || "campo"}`}
                          autoComplete="off"
                          className="min-w-48 flex-1"
                          placeholder="Ex.: Patrícia Costa Ferreira"
                          value={value.text}
                          onChange={(e) => setText(row.key, value.key, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault()
                              if (index === row.values.length - 1 && row.values.length < MAX_VALUES) {
                                addValue(row.key)
                              }
                            }
                          }}
                        />
                        <div className="flex gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="Subir"
                            title="Subir"
                            disabled={index === 0}
                            onClick={() => moveValue(row.key, index, -1)}
                          >
                            ↑
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="Descer"
                            title="Descer"
                            disabled={index === row.values.length - 1}
                            onClick={() => moveValue(row.key, index, 1)}
                          >
                            ↓
                          </Button>
                          <Button type="button" variant="ghost" onClick={() => removeValue(row.key, value.key)}>
                            Remover
                          </Button>
                        </div>
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={row.values.length >= MAX_VALUES}
                      onClick={() => addValue(row.key)}
                    >
                      Adicionar valor
                    </Button>
                  </div>
                </section>
              )
            })}

            {error && (
              <Alert variant="destructive" role="alert">
                <AlertTitle>Não foi possível salvar</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {justSaved && !dirty && (
              <Alert role="status">
                <AlertTitle>Configurações salvas</AlertTitle>
                <AlertDescription>Os botões já aparecem ao abrir um modelo com esses campos.</AlertDescription>
              </Alert>
            )}

            <div className="flex flex-wrap justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy || rows.length >= MAX_PRESETS}
                onClick={addRow}
              >
                Adicionar campo
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy || !dirty}
                  onClick={() => {
                    setRows(toRows(saved))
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
