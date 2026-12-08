import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { buildAutoDocument } from "@/lib/auto-document"
import { DEFAULT_AGENTS, DEFAULT_PROFILES, parseAutomation, readAutomation, writeAutomation } from "@/lib/automation-config"
import type { TemplateField } from "@/lib/fields"

const field = (name: string, type: TemplateField["type"], autoFill: TemplateField["autoFill"] = null): TemplateField => ({
  name,
  label: name,
  type,
  autoFill,
})

// Os mesmos campos do modelo "confidencialidade".
const FIELDS = [
  field("data_por_extenso", "date", "longdate"),
  field("nome_cliente", "text"),
  field("cpf_cliente", "cpf"),
  field("nome_agente", "text"),
  field("data_e_hora", "date", "datetime"),
]

describe("buildAutoDocument", () => {
  // 29/10/2026 15:30 em Brasília (UTC-3).
  const now = new Date("2026-10-29T18:30:00Z")
  const doc = buildAutoDocument("confidencialidade.docx", FIELDS, {
    name: "Marcia Zendron de Campos",
    cpf: "52998224725",
    agent: "Gabriel Carneiro de Oliveira",
    now,
  })

  it("preenche nome, CPF formatado, agente e as datas de Brasília", () => {
    expect(doc.values).toEqual({
      data_por_extenso: "29 de Outubro de 2026",
      nome_cliente: "Marcia Zendron de Campos",
      cpf_cliente: "529.982.247-25",
      nome_agente: "Gabriel Carneiro de Oliveira",
      data_e_hora: "29/10/2026 15:30",
    })
  })

  it("a mensagem é 'modelo - cliente - agente' e o arquivo leva o nome e o CPF", () => {
    expect(doc.caption).toBe("confidencialidade - Marcia Zendron de Campos - Gabriel Carneiro de Oliveira")
    expect(doc.fileName).toBe("confidencialidade-marcia-zendron-de-campos-52998224725.pdf")
  })

  it("campos que não são nome/CPF/agente/data ficam vazios", () => {
    const out = buildAutoDocument("x.docx", [...FIELDS, field("observacao", "textarea"), field("valor_total", "currency")], {
      name: "Ana Souza",
      cpf: "52998224725",
      agent: "A",
      now,
    })
    expect(out.values.observacao).toBe("")
    expect(out.values.valor_total).toBe("")
  })

  it("usa o valor padrão do documento nos campos que não são nome/CPF/agente/data", () => {
    const out = buildAutoDocument(
      "x.docx",
      [...FIELDS, field("observacao", "textarea")],
      { name: "Ana Souza", cpf: "52998224725", agent: "A", now },
      { observacao: "Nenhuma", nome_cliente: "Ignorado" },
    )
    expect(out.values.observacao).toBe("Nenhuma")
    // Nome do cliente é sempre o da mensagem, mesmo com valor padrão configurado.
    expect(out.values.nome_cliente).toBe("Ana Souza")
  })

  it("recusa modelo sem campo de nome ou de CPF do cliente", () => {
    const input = { name: "Ana Souza", cpf: "52998224725", agent: "A", now }
    expect(() => buildAutoDocument("x.docx", [field("nome_agente", "text"), FIELDS[2]], input)).toThrow(/nome do cliente/)
    expect(() => buildAutoDocument("x.docx", [FIELDS[1], FIELDS[3]], input)).toThrow(/CPF/)
  })
})

describe("configuração do documento automático", () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "auto-test-"))
    process.env.AUTOMATION_FILE = path.join(dir, "sub", "auto.json")
  })
  afterEach(async () => {
    delete process.env.AUTOMATION_FILE
    await rm(dir, { recursive: true, force: true })
  })

  const chat = { id: "-1001234", title: "Equipe", kind: "group", accessHash: "55" }

  it("sem arquivo, vem desligado com os documentos de fábrica", async () => {
    expect(await readAutomation()).toEqual({
      enabled: false,
      chat: null,
      agents: DEFAULT_AGENTS,
      profiles: DEFAULT_PROFILES,
      lookupName: true,
    })
  })

  it("grava a lista de agentes limpando espaços, palavras vazias e repetidas", async () => {
    const saved = await writeAutomation({
      enabled: false,
      chat: null,
      agent: "A B",
      agents: [{ name: "  Maria   Souza ", words: [" mari ", "", "MARI", "ma"] }],
      template: "confidencialidade.docx",
    })
    expect(saved.agents).toEqual([{ name: "Maria Souza", words: ["mari", "ma"] }])
    expect((await readAutomation()).agents).toEqual(saved.agents)
  })

  it("respeita uma lista de agentes vazia", async () => {
    const saved = await writeAutomation({ enabled: false, chat: null, agent: "A B", agents: [], template: "a.docx" })
    expect(saved.agents).toEqual([])
  })

  it("recusa agente sem nome ou repetido", () => {
    const base = { enabled: false, chat: null, agent: "A B", template: "a.docx" }
    expect(() => parseAutomation({ ...base, agents: [{ name: " ", words: [] }] })).toThrow(/nome/)
    expect(() => parseAutomation({ ...base, agents: [{ name: "Ana Lima", words: [] }, { name: "ana lima", words: [] }] })).toThrow(/repetido/)
  })

  it("grava e relê, migrando o formato antigo (agent/template soltos) para um perfil", async () => {
    const saved = await writeAutomation({ enabled: true, chat, agent: "  Gabriel   Carneiro ", template: "confidencialidade.docx" })
    expect(saved.profiles[0]).toEqual({ ...DEFAULT_PROFILES[0], agent: "Gabriel Carneiro" })
    expect(saved.profiles.slice(1)).toEqual(DEFAULT_PROFILES.slice(1))
    expect(await readAutomation()).toEqual(saved)
  })

  it("grava e relê uma lista de documentos própria, com valores padrão de campo", async () => {
    const profiles = [
      {
        id: "a",
        name: "Termo",
        keywords: ["termo"],
        template: "confidencialidade.docx",
        agent: "Gabriel",
        fieldDefaults: { observacao: "Nenhuma" },
      },
      {
        id: "b",
        name: "Autodeclaração",
        keywords: ["autodeclaracao", "ficha financeira"],
        template: "Autodeclaracao financeira.docx",
        agent: "Leonardo",
        fieldDefaults: {},
      },
    ]
    const saved = await writeAutomation({ enabled: false, chat: null, agents: [], profiles })
    expect(saved.profiles).toEqual(profiles)
    expect(await readAutomation()).toEqual(saved)
  })

  it("ignora valor padrão vazio e recusa valor padrão longo demais", async () => {
    const base = { id: "a", name: "Termo", keywords: ["termo"], template: "confidencialidade.docx", agent: "Gabriel" }
    const saved = await writeAutomation({
      enabled: false,
      chat: null,
      agents: [],
      profiles: [{ ...base, fieldDefaults: { observacao: "", preenchido: "ok" } }],
    })
    expect(saved.profiles[0].fieldDefaults).toEqual({ preenchido: "ok" })
    expect(() =>
      parseAutomation({
        enabled: false,
        chat: null,
        agents: [],
        profiles: [{ ...base, fieldDefaults: { x: "a".repeat(301) } }],
      }),
    ).toThrow(/valor padrão/)
  })

  it.each([
    [{ enabled: true, chat: null, agent: "A", template: "a.docx" }, /Escolha o chat/],
    [{ enabled: false, chat: null, agent: " ", template: "a.docx" }, /agente/],
    [{ enabled: false, chat: null, agent: "A", template: "../a.docx" }, /modelo/],
    [{ enabled: false, chat: null, agent: "A", template: "a.txt" }, /modelo/],
    [{ enabled: false, chat: { id: "abc", title: "x", kind: "group" }, agent: "A", template: "a.docx" }, /inválido/],
    [{ enabled: false, chat: null, profiles: [] }, /documento/],
    [{ enabled: false, chat: null, profiles: [{ name: "X", keywords: [], template: "a.docx", agent: "A" }] }, /palavra-chave/],
    [{ enabled: false, chat: null, profiles: [{ name: "", keywords: ["x"], template: "a.docx", agent: "A" }] }, /nome/],
    [null, /Formato/],
  ])("recusa %j", (input, message) => {
    expect(() => parseAutomation(input)).toThrow(message)
  })
})
