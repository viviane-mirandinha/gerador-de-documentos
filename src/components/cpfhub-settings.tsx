"use client"

import { LoaderCircle } from "lucide-react"
import { useEffect, useState } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { CpfHubPublic, CpfHubQuota } from "@/lib/cpfhub"
import { MAX_LABEL_LENGTH, type CpfHubMapping } from "@/lib/cpfhub-shared"

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { message?: string }
    if (data.message) return data.message
  } catch {
    /* corpo não era JSON */
  }
  return "Algo deu errado. Tente de novo."
}

type MappingText = Record<keyof CpfHubMapping, string>

const MAPPING_ROWS: { key: keyof CpfHubMapping; label: string; hint: string }[] = [
  { key: "name", label: "Nome", hint: "ex.: nome_cliente" },
  { key: "nameUpper", label: "Nome em letras maiúsculas", hint: "ex.: nome_cliente_maiusculo" },
  { key: "birthDate", label: "Data de nascimento", hint: "ex.: data_nascimento_cliente" },
  { key: "age", label: "Idade", hint: "ex.: idade_cliente" },
  { key: "gender", label: "Sexo / gênero", hint: "ex.: sexo_cliente" },
]

const toText = (mapping: CpfHubMapping): MappingText => ({
  name: mapping.name.join(", "),
  nameUpper: mapping.nameUpper.join(", "),
  birthDate: mapping.birthDate.join(", "),
  age: mapping.age.join(", "),
  gender: mapping.gender.join(", "),
})
const split = (text: string) => text.split(/[,;\n]/).map((n) => n.trim()).filter(Boolean)

export function CpfHubSettings() {
  const [view, setView] = useState<CpfHubPublic | null>(null)
  const [stored, setStored] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [apiKey, setApiKey] = useState("")
  const [apicpfKey, setApicpfKey] = useState("")
  const [mapping, setMapping] = useState<MappingText>({ name: "", nameUpper: "", birthDate: "", age: "", gender: "" })
  const [male, setMale] = useState("")
  const [female, setFemale] = useState("")
  const [busy, setBusy] = useState<"saving" | "testing" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [justSaved, setJustSaved] = useState(false)
  const [quota, setQuota] = useState<CpfHubQuota | null>(null)
  const [quotaError, setQuotaError] = useState<string | null>(null)

  function load(data: CpfHubPublic & { stored?: number }) {
    setView(data)
    setStored(data.stored ?? 0)
    setMapping(toText(data.mapping))
    setMale(data.labels.male)
    setFemale(data.labels.female)
    setApiKey("")
    setApicpfKey("")
  }

  useEffect(() => {
    let cancelled = false
    fetch("/api/cpfhub", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response))
        return (await response.json()) as CpfHubPublic & { stored?: number }
      })
      .then((data) => {
        if (!cancelled) load(data)
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error && e.message ? e.message : "Não consegui ler a configuração.")
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function save(extra: { clearKey?: boolean; clearApicpfKey?: boolean } = {}) {
    setBusy("saving")
    setError(null)
    setJustSaved(false)
    setQuota(null)
    setQuotaError(null)
    try {
      const response = await fetch("/api/cpfhub", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey,
          apicpfKey,
          ...extra,
          mapping: {
            name: split(mapping.name),
            nameUpper: split(mapping.nameUpper),
            birthDate: split(mapping.birthDate),
            age: split(mapping.age),
            gender: split(mapping.gender),
          },
          labels: { male, female },
        }),
      })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      load((await response.json()) as CpfHubPublic & { stored?: number })
      setJustSaved(true)
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setBusy(null)
    }
  }

  async function clearCache() {
    setBusy("saving")
    try {
      const response = await fetch("/api/cpfhub", { method: "DELETE" })
      if (response.ok) setStored(0)
      else setError(await readError(response))
    } catch {
      setError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setBusy(null)
    }
  }

  async function test() {
    setBusy("testing")
    setQuota(null)
    setQuotaError(null)
    try {
      const response = await fetch("/api/cpfhub/quota", { cache: "no-store" })
      if (!response.ok) {
        setQuotaError(await readError(response))
        return
      }
      setQuota((await response.json()) as CpfHubQuota)
    } catch {
      setQuotaError("Não consegui falar com o servidor local. Ele está rodando?")
    } finally {
      setBusy(null)
    }
  }

  const changed = (set: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    set(e.target.value)
    setJustSaved(false)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Consulta de CPF</CardTitle>
        <CardDescription>
          Ao criar um documento, o botão <span className="font-medium">Buscar dados</span> no campo do CPF consulta
          primeiro a <span className="font-medium">apicpf.com</span> e preenche sozinho o nome (também em maiúsculas), a
          data de nascimento, a idade e o sexo. Se ela não achar, o botão muda de cor e de texto, e a{" "}
          <span className="font-medium">CPFHub.io</span> só é consultada se você clicar de novo. Nenhuma das duas
          informa endereço nem telefone.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loadError ? (
          <Alert variant="destructive" role="alert">
            <AlertTitle>Não consegui abrir a configuração</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : view === null ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="apicpf-chave">1ª busca: chave da apicpf.com</Label>
              <Input
                id="apicpf-chave"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  view.hasApicpfKey ? `Chave salva (termina em ${view.apicpfKeyHint}). Digite para trocar.` : "Cole a chave aqui"
                }
                value={apicpfKey}
                onChange={changed(setApicpfKey)}
              />
              <p className="text-xs text-muted-foreground">
                Plano grátis em apicpf.com (100 consultas por dia, 6 por minuto). CPF que já está na base deles não gasta
                nada; só a busca em base externa gasta 1 crédito, e o saldo aparece depois de cada busca.
              </p>
              {view.hasApicpfKey && (
                <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void save({ clearApicpfKey: true })}>
                  Apagar chave da apicpf
                </Button>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cpfhub-chave">2ª busca (só se você clicar): chave da CPFHub.io</Label>
              <Input
                id="cpfhub-chave"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={view.hasKey ? `Chave salva (termina em ${view.keyHint}). Digite para trocar.` : "Cole a chave aqui"}
                value={apiKey}
                onChange={changed(setApiKey)}
              />
              <p className="text-xs text-muted-foreground">
                Crie a conta grátis (50 créditos) em cpfhub.io e copie a chave no painel, em API Keys. Ela fica só neste
                computador, em <span className="font-mono">config/cpfhub.json</span>, e não volta para a tela. Cada
                CPF encontrado gasta 1 crédito; o mesmo CPF não é cobrado de novo por 10 minutos.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-sm">
              <p className="min-w-0 flex-1 text-muted-foreground">
                Consultas feitas com sucesso na apicpf ficam guardadas por 30 dias em{" "}
                <span className="font-mono">config/cache-cpf.json</span>: o mesmo CPF não é puxado de novo.{" "}
                <span className="font-medium text-foreground">
                  {stored === 0 ? "Nenhum CPF guardado." : stored === 1 ? "1 CPF guardado." : `${stored} CPFs guardados.`}
                </span>
              </p>
              <Button type="button" variant="outline" size="sm" disabled={busy !== null || stored === 0} onClick={() => void clearCache()}>
                Apagar guardados
              </Button>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">Em qual campo do modelo cada dado entra</p>
              <p className="text-xs text-muted-foreground">
                Nomes dos campos como estão no modelo, separados por vírgula. Vale o primeiro que existir no modelo
                aberto; dado sem campo no modelo é ignorado.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {MAPPING_ROWS.map((row) => (
                  <div key={row.key} className="space-y-1.5">
                    <Label htmlFor={`cpfhub-${row.key}`}>{row.label}</Label>
                    <Input
                      id={`cpfhub-${row.key}`}
                      autoComplete="off"
                      placeholder={row.hint}
                      value={mapping[row.key]}
                      onChange={changed((value) => setMapping((m) => ({ ...m, [row.key]: value })))}
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cpfhub-masculino">Texto para sexo masculino</Label>
                <Input id="cpfhub-masculino" maxLength={MAX_LABEL_LENGTH} value={male} onChange={changed(setMale)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cpfhub-feminino">Texto para sexo feminino</Label>
                <Input id="cpfhub-feminino" maxLength={MAX_LABEL_LENGTH} value={female} onChange={changed(setFemale)} />
              </div>
            </div>

            {error && (
              <Alert variant="destructive" role="alert">
                <AlertTitle>Não foi possível salvar</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {justSaved && !error && (
              <Alert role="status">
                <AlertTitle>Configuração salva</AlertTitle>
              </Alert>
            )}
            {quota && (
              <Alert role="status">
                <AlertTitle>Chave aceita</AlertTitle>
                <AlertDescription>
                  Plano {quota.plan}: {quota.remainingCredits} créditos restantes ({quota.usedCredits} usados no período).
                </AlertDescription>
              </Alert>
            )}
            {quotaError && (
              <Alert variant="destructive" role="alert">
                <AlertTitle>Não consegui testar a chave</AlertTitle>
                <AlertDescription>{quotaError}</AlertDescription>
              </Alert>
            )}

            <div className="flex flex-wrap justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={busy !== null || !view.hasKey} onClick={() => void test()}>
                  {busy === "testing" && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
                  Testar chave da CPFHub
                </Button>
                {view.hasKey && (
                  <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void save({ clearKey: true })}>
                    Apagar chave da CPFHub
                  </Button>
                )}
              </div>
              <Button type="button" disabled={busy !== null} onClick={() => void save()}>
                {busy === "saving" && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
                {busy === "saving" ? "Salvando…" : "Salvar"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              &ldquo;Testar chave da CPFHub&rdquo; usa a chave já salva e não gasta crédito. Salve antes de testar. A apicpf não tem teste grátis: o saldo dela aparece depois de uma busca.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
