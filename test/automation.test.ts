import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { buildAutoDocument } from "@/lib/auto-document"
import { DEFAULT_AGENT, parseAutomation, readAutomation, writeAutomation } from "@/lib/automation-config"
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

  it("sem arquivo, vem desligado com o agente padrão", async () => {
    expect(await readAutomation()).toEqual({
      enabled: false,
      chat: null,
      agent: DEFAULT_AGENT,
      template: "confidencialidade.docx",
    })
  })

  it("grava e relê, limpando o nome do agente", async () => {
    const saved = await writeAutomation({ enabled: true, chat, agent: "  Gabriel   Carneiro ", template: "confidencialidade.docx" })
    expect(saved.agent).toBe("Gabriel Carneiro")
    expect(await readAutomation()).toEqual(saved)
  })

  it.each([
    [{ enabled: true, chat: null, agent: "A", template: "a.docx" }, /Escolha o chat/],
    [{ enabled: false, chat: null, agent: " ", template: "a.docx" }, /agente/],
    [{ enabled: false, chat: null, agent: "A", template: "../a.docx" }, /modelo/],
    [{ enabled: false, chat: null, agent: "A", template: "a.txt" }, /modelo/],
    [{ enabled: false, chat: { id: "abc", title: "x", kind: "group" }, agent: "A", template: "a.docx" }, /inválido/],
    [null, /Formato/],
  ])("recusa %j", (input, message) => {
    expect(() => parseAutomation(input)).toThrow(message)
  })
})
