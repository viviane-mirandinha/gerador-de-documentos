import { describe, expect, it } from "vitest"

import type { TemplateField } from "@/lib/fields"
import {
  applicableClientValues,
  clientDocument,
  clientKey,
  upsertClient,
  draftValues,
  groupTemplates,
  isClientField,
  pickClientValues,
  timeAgo,
} from "@/lib/memory"

const field = (name: string, type: TemplateField["type"], autoFill: TemplateField["autoFill"] = null): TemplateField => ({
  name,
  label: name,
  type,
  autoFill,
})

const fields = [
  field("nome_cliente", "text"),
  field("cpf_cliente", "cpf"),
  field("endereco_cliente", "textarea"),
  field("observacao", "textarea"),
  field("valor_total", "currency"),
  field("data", "date", "date"),
]

describe("último cliente", () => {
  it("só guarda dados da pessoa", () => {
    expect(fields.filter(isClientField).map((f) => f.name)).toEqual(["nome_cliente", "cpf_cliente", "endereco_cliente"])
  })

  it("pega só o que está preenchido e aplica em outro modelo pelo nome do campo", () => {
    const saved = pickClientValues(fields, {
      nome_cliente: " João ",
      cpf_cliente: "123",
      endereco_cliente: "",
      valor_total: "10,00",
    })
    expect(saved).toEqual({ nome_cliente: "João", cpf_cliente: "123" })
    const other = [field("nome_cliente", "text"), field("rg", "text")]
    expect(applicableClientValues(other, { label: "João", values: saved })).toEqual({ nome_cliente: "João" })
  })
})

describe("lista dos últimos clientes", () => {
  const ana = { label: "Ana", values: { nome_cliente: "Ana", cpf_cliente: "529.982.247-25" } }
  const beto = { label: "Beto", values: { nome_cliente: "Beto" } }

  it("põe o mais recente no topo, sem repetir o mesmo cliente", () => {
    const list = upsertClient(upsertClient([], ana), beto)
    expect(list.map((c) => c.label)).toEqual(["Beto", "Ana"])
    // Mesmo CPF digitado sem máscara = mesmo cliente.
    const again = upsertClient(list, { label: "Ana S.", values: { cpf: "52998224725" } })
    expect(again.map((c) => c.label)).toEqual(["Ana S.", "Beto"])
  })

  it("soma os dados do mesmo cliente vindos de modelos diferentes", () => {
    const merged = upsertClient([ana], { label: "Ana", values: { cpf_cliente: "529.982.247-25", rg: "123" } })
    expect(merged).toHaveLength(1)
    expect(merged[0].values).toEqual({ nome_cliente: "Ana", cpf_cliente: "529.982.247-25", rg: "123" })
  })

  it("guarda no máximo 10 e ignora cliente sem dados", () => {
    let list: ReturnType<typeof upsertClient> = []
    for (let i = 0; i < 12; i++) list = upsertClient(list, { label: `C${i}`, values: { nome_cliente: `C${i}` } })
    expect(list).toHaveLength(10)
    expect(list[0].label).toBe("C11")
    expect(list.at(-1)?.label).toBe("C2")
    expect(upsertClient(list, { label: "x", values: {} })).toBe(list)
  })

  it("identifica por CPF/CNPJ ou, sem ele, pelo nome", () => {
    expect(clientKey(ana)).toBe("doc:52998224725")
    expect(clientKey(beto)).toBe("nome:beto")
    expect(clientDocument(ana)).toBe("529.982.247-25")
    expect(clientDocument(beto)).toBeUndefined()
  })
})

describe("rascunho", () => {
  it("ignora campos vazios e os preenchidos sozinho", () => {
    expect(draftValues(fields, { nome_cliente: "Ana", data: "01/01/2026", observacao: "  " })).toEqual({
      nome_cliente: "Ana",
    })
  })
})

describe("favoritos e recentes", () => {
  const templates = ["a", "b", "c", "d", "e"].map((name) => ({ name }))

  it("agrupa favoritos, recentes e o resto, sem repetir", () => {
    const groups = groupTemplates(templates, ["c"], ["b", "c", "x"])
    expect(groups.map((g) => [g.group, g.items.map((t) => t.name)])).toEqual([
      ["favoritos", ["c"]],
      ["recentes", ["b"]],
      ["outros", ["a", "d", "e"]],
    ])
  })

  it("sem favoritos nem recentes, tudo fica em outros", () => {
    expect(groupTemplates(templates, [], []).map((g) => g.group)).toEqual(["outros"])
  })
})

describe("timeAgo", () => {
  const now = 1_000_000_000_000
  it.each([
    [30_000, "agora há pouco"],
    [5 * 60_000, "há 5 min"],
    [3 * 3_600_000, "há 3 h"],
    [24 * 3_600_000, "há 1 dia"],
    [3 * 24 * 3_600_000, "há 3 dias"],
  ])("%d ms", (ago, text) => {
    expect(timeAgo(now - ago, now)).toBe(text)
  })
})
