import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ageFrom, clearStored, cpfCacheFile, LookupError, lookupCpf, parseCpfHub, publicView, readCpfHub, readQuota, storedCount, writeCpfHub } from "@/lib/cpfhub"
import { applyLookup, DEFAULT_LABELS, DEFAULT_MAPPING, type CpfHubData } from "@/lib/cpfhub-shared"

const CPF = "52998224725"

function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })
}

describe("idade", () => {
  const now = new Date("2026-11-06T15:00:00Z")
  it.each([
    ["14/08/1960", 66],
    ["06/11/1990", 36],
    ["07/11/1990", 35],
    ["15/06/2026", 0],
  ])("%s → %s", (born, age) => expect(ageFrom(born, now)).toBe(age))

  it("data inválida ou no futuro dá null", () => {
    expect(ageFrom("", now)).toBeNull()
    expect(ageFrom("1990-06-15", now)).toBeNull()
    expect(ageFrom("15/06/2030", now)).toBeNull()
    expect(ageFrom("15/13/1990", now)).toBeNull()
  })
})

describe("applyLookup", () => {
  const data: CpfHubData = { cpf: CPF, name: "Ana Souza", nameUpper: "ANA SOUZA", gender: "F", birthDate: "15/06/1990", age: 36 }
  const fields = [
    { name: "nome_cliente" },
    { name: "nome_cliente_maiusculo" },
    { name: "dataNascimentoCliente" },
    { name: "idade_cliente" },
    { name: "Sexo" },
    { name: "endereco_cliente" },
  ]

  it("preenche os campos que existem no modelo, ignorando maiúsculas e separadores", () => {
    expect(applyLookup(fields, data, DEFAULT_MAPPING, DEFAULT_LABELS)).toEqual({
      nome_cliente: "Ana Souza",
      nome_cliente_maiusculo: "ANA SOUZA",
      dataNascimentoCliente: "15/06/1990",
      idade_cliente: "36",
      Sexo: "Feminino",
    })
  })

  it("dado sem campo no modelo é ignorado, e dado que a consulta não trouxe não apaga nada", () => {
    const out = applyLookup([{ name: "nome_cliente" }], { ...data, gender: null, age: null, birthDate: "" }, DEFAULT_MAPPING, DEFAULT_LABELS)
    expect(out).toEqual({ nome_cliente: "Ana Souza" })
  })

  it("usa o primeiro nome da lista que existir e o texto de gênero configurado", () => {
    const mapping = { ...DEFAULT_MAPPING, gender: ["nao_existe", "sexo"] }
    const out = applyLookup([{ name: "sexo" }], { ...data, gender: "M" }, mapping, { male: "M", female: "F" })
    expect(out).toEqual({ sexo: "M" })
  })
})

describe("configuração", () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "cpfhub-test-"))
    process.env.CPFHUB_FILE = path.join(dir, "sub", "cpfhub.json")
  })
  afterEach(async () => {
    delete process.env.CPFHUB_FILE
    await rm(dir, { recursive: true, force: true })
  })

  it("sem arquivo: sem chave e com os campos padrão", async () => {
    const config = await readCpfHub()
    expect(config.apiKey).toBe("")
    expect(config.mapping).toEqual(DEFAULT_MAPPING)
    expect(publicView(config)).toMatchObject({ hasKey: false, keyHint: "" })
  })

  it("grava a chave e nunca a devolve inteira; chave vazia mantém a salva", async () => {
    await writeCpfHub({ apiKey: " segredo-1234 " })
    const view = publicView(await readCpfHub())
    expect(view).toMatchObject({ hasKey: true, keyHint: "1234" })
    expect(JSON.stringify(view)).not.toContain("segredo")
    await writeCpfHub({ apiKey: "", mapping: { name: ["nome"] } })
    const kept = await readCpfHub()
    expect(kept.apiKey).toBe("segredo-1234")
    expect(kept.mapping.name).toEqual(["nome"])
    expect(JSON.parse(await readFile(process.env.CPFHUB_FILE as string, "utf8")).apiKey).toBe("segredo-1234")
  })

  it("clearKey apaga só a chave da CPFHub e clearApicpfKey só a da apicpf", async () => {
    await writeCpfHub({ apiKey: "abc", apicpfKey: "xyz" })
    await writeCpfHub({ clearKey: true })
    expect(await readCpfHub()).toMatchObject({ apiKey: "", apicpfKey: "xyz" })
    await writeCpfHub({ apiKey: "abc", clearApicpfKey: true })
    expect(await readCpfHub()).toMatchObject({ apiKey: "abc", apicpfKey: "" })
    const view = publicView(await readCpfHub())
    expect(view).toMatchObject({ hasKey: true, keyHint: "abc", hasApicpfKey: false, apicpfKeyHint: "" })
  })

  it.each([
    [{ apiKey: "tem espaço" }, /chave/],
    [{ mapping: { name: ["nome cliente!"] } }, /nome de campo/],
    [{ mapping: { name: "nome" } }, /formato/],
    [{ labels: { male: " " } }, /gênero/],
  ])("recusa %j", (input, message) => {
    expect(() => parseCpfHub(input)).toThrow(message)
  })

  it("limpa os nomes dos campos (espaços e repetidos)", () => {
    expect(parseCpfHub({ mapping: { name: [" nome_cliente ", "", "nome_cliente", "nome"] } }).mapping.name).toEqual([
      "nome_cliente",
      "nome",
    ])
  })
})

describe("consulta", () => {
  let dir: string
  const fetchMock = vi.fn()
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "cpfhub-test-"))
    process.env.CPFHUB_FILE = path.join(dir, "cpfhub.json")
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    await writeCpfHub({ apicpfKey: "chave-apicpf", apiKey: "chave-cpfhub" }) // também limpa o cache
  })
  afterEach(async () => {
    vi.unstubAllGlobals()
    delete process.env.CPFHUB_FILE
    await rm(dir, { recursive: true, force: true })
  })

  const NOW = new Date("2026-11-06T15:00:00Z")
  const apicpfFound = { code: 200, data: { cpf: CPF, nome: "ANA MARIA DA SILVA", genero: "F", data_nascimento: "1990-06-15" } }
  const cpfhubFound = {
    success: true,
    data: { cpf: CPF, name: "ANA MARIA DA SILVA", nameUpper: "ANA MARIA DA SILVA", gender: "F", birthDate: "15/06/1990" },
  }
  const EXPECTED = { cpf: CPF, name: "Ana Maria da Silva", nameUpper: "ANA MARIA DA SILVA", gender: "F", birthDate: "15/06/1990", age: 36 }

  it("a 1ª fonte é a apicpf: chave no header, data convertida, nome em Nome Próprio e idade calculada", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, apicpfFound, { "x-credits-remaining": "847" }))
    const result = await lookupCpf("529.982.247-25", undefined, NOW)
    expect(result).toEqual({ data: EXPECTED, provider: "apicpf", credits: 847 })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`https://apicpf.com/api/consulta?cpf=${CPF}`)
    expect((init.headers as Record<string, string>)["X-API-KEY"]).toBe("chave-apicpf")
  })

  it("a CPFHub só é consultada quando pedida, com a chave dela", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, cpfhubFound))
    const result = await lookupCpf(CPF, "cpfhub", NOW)
    expect(result).toEqual({ data: EXPECTED, provider: "cpfhub", credits: undefined })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`https://api.cpfhub.io/cpf/${CPF}`)
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("chave-cpfhub")
  })

  it("apicpf não achou: erro com fallback, e a CPFHub NÃO é chamada sozinha", async () => {
    fetchMock.mockResolvedValueOnce(reply(404, { code: 404, message: "Pessoa não encontrada com o CPF informado" }))
    const error = await lookupCpf(CPF, "apicpf", NOW).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LookupError)
    expect((error as LookupError).fallback).toBe(true)
    expect((error as LookupError).message).toMatch(/apicpf.com não achou/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((fetchMock.mock.calls[0] as [string])[0]).toContain("apicpf.com")
  })

  it("gênero I (indefinido) não preenche o sexo; data inválida fica vazia", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { code: 200, data: { nome: "Ana Souza", genero: "I", data_nascimento: "" } }))
    const { data } = await lookupCpf(CPF, "apicpf", NOW)
    expect(data).toMatchObject({ gender: null, birthDate: "", age: null, nameUpper: "ANA SOUZA" })
  })

  const DAY = 24 * 60 * 60_000

  it("apicpf: o mesmo CPF fica guardado por 30 dias e não é puxado (nem cobrado) de novo", async () => {
    fetchMock.mockImplementation(async () => reply(200, apicpfFound))
    const first = await lookupCpf(CPF, "apicpf", NOW)
    expect(first.cached).toBeUndefined()
    const again = await lookupCpf(CPF, "apicpf", new Date(NOW.getTime() + 29 * DAY))
    expect(again).toMatchObject({ cached: true, provider: "apicpf", data: { name: "Ana Maria da Silva", birthDate: "15/06/1990" } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    // passou de 30 dias: consulta de novo
    const later = await lookupCpf(CPF, "apicpf", new Date(NOW.getTime() + 31 * DAY))
    expect(later.cached).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("a idade guardada é recalculada na data da consulta, não congelada", async () => {
    fetchMock.mockImplementation(async () => reply(200, apicpfFound)) // nascida em 15/06/1990
    await lookupCpf(CPF, "apicpf", new Date("2026-06-10T15:00:00Z")) // 35 anos
    const next = await lookupCpf(CPF, "apicpf", new Date("2026-06-20T15:00:00Z")) // 10 dias depois: 36
    expect(next).toMatchObject({ cached: true, data: { age: 36 } })
  })

  it("o cache vale para a CPFHub também: CPF já guardado não gasta crédito lá", async () => {
    fetchMock.mockImplementation(async () => reply(200, apicpfFound))
    await lookupCpf(CPF, "apicpf", NOW)
    const viaCpfhub = await lookupCpf(CPF, "cpfhub", NOW)
    expect(viaCpfhub.cached).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("o arquivo guarda só nome, nascimento e sexo (sem chave)", async () => {
    fetchMock.mockImplementation(async () => reply(200, apicpfFound))
    await lookupCpf(CPF, "apicpf", NOW)
    const text = await readFile(cpfCacheFile(), "utf8")
    expect(JSON.parse(text)[CPF].data).toEqual({ cpf: CPF, name: "Ana Maria da Silva", nameUpper: "ANA MARIA DA SILVA", gender: "F", birthDate: "15/06/1990" })
    expect(text).not.toContain("chave-")
    expect(await storedCount(NOW)).toBe(1)
  })

  it("falhas não são guardadas, e consulta da CPFHub fica só na memória (10 minutos)", async () => {
    fetchMock.mockResolvedValueOnce(reply(404, { code: 404, message: "não achada" }))
    await expect(lookupCpf(CPF, "apicpf", NOW)).rejects.toThrow(/não achou/)
    expect(await storedCount(NOW)).toBe(0)

    fetchMock.mockImplementation(async () => reply(200, cpfhubFound))
    await lookupCpf(CPF, "cpfhub", NOW)
    expect(await storedCount(NOW)).toBe(0)
    expect((await lookupCpf(CPF, "cpfhub", new Date(NOW.getTime() + 5 * 60_000))).cached).toBe(true)
    expect((await lookupCpf(CPF, "cpfhub", new Date(NOW.getTime() + 11 * 60_000))).cached).toBeUndefined()
  })

  it("arquivo de cache estragado é ignorado; limpar apaga tudo", async () => {
    await writeFile(cpfCacheFile(), "{isso não é json")
    fetchMock.mockImplementation(async () => reply(200, apicpfFound))
    await lookupCpf(CPF, "apicpf", NOW) // não quebra, consulta e regrava
    expect(await storedCount(NOW)).toBe(1)
    await clearStored()
    expect(await storedCount(NOW)).toBe(0)
    await lookupCpf(CPF, "apicpf", NOW)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("entrada adulterada no arquivo (sem os campos certos) é descartada", async () => {
    await writeFile(cpfCacheFile(), JSON.stringify({ [CPF]: { at: NOW.getTime(), data: { cpf: CPF, name: 5 } } }))
    fetchMock.mockImplementation(async () => reply(200, apicpfFound))
    const result = await lookupCpf(CPF, "apicpf", NOW)
    expect(result.cached).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("CPF incompleto ou inválido nem chega na API, e não oferece a outra fonte", async () => {
    const error = await lookupCpf("123").catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(LookupError)
    await expect(lookupCpf("123")).rejects.toThrow(/completo/)
    await expect(lookupCpf("11111111111")).rejects.toThrow(/inválido/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("sem a chave da fonte, pede para configurar (com fallback)", async () => {
    await writeCpfHub({ clearApicpfKey: true })
    const error = await lookupCpf(CPF, "apicpf").catch((e: unknown) => e)
    expect((error as LookupError).message).toMatch(/chave da API da apicpf/)
    expect((error as LookupError).fallback).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    await writeCpfHub({ clearKey: true })
    await expect(lookupCpf(CPF, "cpfhub")).rejects.toThrow(/chave da API da CPFHub/)
  })

  it.each([
    ["apicpf", 401, { code: 401, message: "API key inválida" }, /não aceitou a chave/],
    ["apicpf", 402, { code: 402, message: "Sem créditos" }, /sem créditos/],
    ["apicpf", 403, { code: 403, message: "API key expirada" }, /expirada/],
    ["apicpf", 429, { code: 429, message: "Limite diário excedido" }, /limitou.*diário/],
    ["cpfhub", 403, { success: false, error: { message: "Limite de créditos excedido" } }, /créditos/],
    ["cpfhub", 429, { success: false, error: { message: "devagar" } }, /Espere 7 segundos/],
  ] as const)("%s: erro %s vira mensagem em português", async (provider, status, body, message) => {
    fetchMock.mockResolvedValueOnce(reply(status, body, { "retry-after": "7" }))
    await expect(lookupCpf(CPF, provider)).rejects.toThrow(message)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("repete em falha passageira do servidor (503) e depois dá certo", async () => {
    fetchMock
      .mockResolvedValueOnce(reply(503, { code: 503, message: "indisponível" }))
      .mockResolvedValueOnce(reply(200, apicpfFound))
    expect((await lookupCpf(CPF)).data.name).toBe("Ana Maria da Silva")
    expect(fetchMock).toHaveBeenCalledTimes(2)
  }, 10_000)

  it("sem internet, avisa sem expor detalhes", async () => {
    fetchMock.mockRejectedValueOnce(new Error("ENOTFOUND apicpf.com"))
    const error = await lookupCpf(CPF).catch((e: unknown) => e)
    expect((error as LookupError).message).toMatch(/Não consegui falar com a apicpf/)
    expect((error as LookupError).message).not.toMatch(/ENOTFOUND/)
    expect((error as LookupError).fallback).toBe(true)
  })

  it("saldo da CPFHub: confere a chave em /quota", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { plan: "Grátis", remainingCredits: 50, usedCredits: 0 } }))
    expect(await readQuota()).toEqual({ plan: "Grátis", remainingCredits: 50, usedCredits: 0 })
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe("https://api.cpfhub.io/quota")
  })
})
