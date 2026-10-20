import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { DEFAULT_PRESETS, parsePresets, presetValues } from "@/lib/presets"
import { readPresets, writePresets } from "@/lib/presets-store"

describe("valores predefinidos", () => {
  it("limpa espaços, valores vazios e repetidos e tira as chaves do código", () => {
    expect(
      parsePresets([{ field: " {{nome_agente}} ", values: [" Ana ", "", "Ana", "Bia"] }]),
    ).toEqual([{ field: "nome_agente", values: ["Ana", "Bia"] }])
  })

  it.each([
    [[{ field: "", values: ["a"] }], /sem código/],
    [[{ field: "nome agente", values: ["a"] }], /espaços/],
    [[{ field: "#lista", values: ["a"] }], /começar/],
    [[{ field: "x", values: ["", " "] }], /pelo menos um valor/],
    [[{ field: "x", values: ["a"] }, { field: "X", values: ["b"] }], /mais de uma vez/],
    [{ field: "x" }, /inválido/],
    [[{ field: "x", values: [1] }], /inválido/],
  ])("recusa %j", (input, message) => {
    expect(() => parsePresets(input)).toThrow(message)
  })

  it("acha os valores pelo nome do campo, sem ligar para maiúsculas e acentos", () => {
    const presets = [{ field: "nome_agente", values: ["Ana"] }]
    expect(presetValues(presets, "Nome_Agente")).toEqual(["Ana"])
    expect(presetValues(presets, "nome_cliente")).toEqual([])
  })

  it("já vem com os agentes", () => {
    expect(presetValues(DEFAULT_PRESETS, "nome_agente")).toEqual([
      "Patrícia Costa Ferreira",
      "Gabriel Carneiro de Oliveira",
    ])
  })
})

describe("arquivo de configurações", () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "presets-test-"))
    process.env.PRESETS_FILE = path.join(dir, "sub", "predefinidos.json")
  })
  afterEach(async () => {
    delete process.env.PRESETS_FILE
    await rm(dir, { recursive: true, force: true })
  })

  it("usa o padrão enquanto o arquivo não existe", async () => {
    expect(await readPresets()).toEqual(DEFAULT_PRESETS)
  })

  it("grava, relê e aceita lista vazia", async () => {
    await writePresets([{ field: "cidade", values: ["Recife"] }])
    expect(await readPresets()).toEqual([{ field: "cidade", values: ["Recife"] }])
    const text = await readFile(process.env.PRESETS_FILE!, "utf8")
    expect(JSON.parse(text)).toEqual({ presets: [{ field: "cidade", values: ["Recife"] }] })
    await writePresets([])
    expect(await readPresets()).toEqual([])
  })

  it("não grava lista inválida", async () => {
    await writePresets([{ field: "a", values: ["1"] }])
    await expect(writePresets([{ field: "", values: ["x"] }])).rejects.toThrow()
    expect(await readPresets()).toEqual([{ field: "a", values: ["1"] }])
  })

  it("avisa quando o arquivo está corrompido", async () => {
    await writePresets([])
    await writeFile(process.env.PRESETS_FILE!, "{ isto não é json")
    await expect(readPresets()).rejects.toThrow(/com erro/)
  })
})
