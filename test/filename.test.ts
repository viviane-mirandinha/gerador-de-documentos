import { describe, expect, it } from "vitest"

import { toField } from "@/lib/fields"
import { buildPdfFileName, buildTelegramText, pickClientNameField, pickCpfField, slugify } from "@/lib/filename"

const fields = (...names: string[]) => names.map(toField)

describe("slugify", () => {
  it("tira acento e símbolos", () => {
    expect(slugify("Marcos Souza  Costa")).toBe("marcos-souza-costa")
    expect(slugify("José da Conceição Ávila")).toBe("jose-da-conceicao-avila")
    expect(slugify("  --A_b/c.. ")).toBe("a-b-c")
  })
})

describe("nome do cliente", () => {
  it.each([
    [["data", "nome_cliente", "cpf"], "nome_cliente"],
    [["empresa", "nome_completo", "cpf"], "nome_completo"],
    [["nome"], "nome"],
    [["nome_empresa", "nome_contratante"], "nome_contratante"],
    [["nome_do_pai", "nome_da_mae", "nome_cliente"], "nome_cliente"],
    [["razao_social", "cliente"], "cliente"],
    [["Nome_Completo"], "Nome_Completo"],
    [["nomeCliente"], "nomeCliente"],
    [["nmoe_cliente"], "nmoe_cliente"], // errado
    [["nome_do_comprador", "nome_testemunha"], "nome_do_comprador"],
  ])("%j → %s", (names, expected) => {
    expect(pickClientNameField(fields(...names))?.name).toBe(expected)
  })

  it("não escolhe campo que não é nome de pessoa", () => {
    expect(pickClientNameField(fields("empresa", "cidade", "valor_total", "data"))).toBeNull()
    expect(pickClientNameField(fields("endereco_cliente"))).toBeNull() // textarea
  })
})

describe("CPF", () => {
  it("prefere o do cliente", () => {
    expect(pickCpfField(fields("cpf_conjuge", "cpf_cliente"))?.name).toBe("cpf_cliente")
    expect(pickCpfField(fields("cpf_testemunha", "cpf"))?.name).toBe("cpf")
  })
  it("sem afinidade, pega o primeiro", () => {
    expect(pickCpfField(fields("cpf_a", "cpf_b"))?.name).toBe("cpf_a")
  })
})

describe("buildPdfFileName", () => {
  const f = fields("data", "nome_cliente", "cpf_cliente", "valor")
  it("monta documento-cliente-cpf", () => {
    expect(
      buildPdfFileName("cliente_do_mes.docx", f, {
        nome_cliente: "Marcos Souza Costa",
        cpf_cliente: "123.123.123-12",
      }),
    ).toBe("cliente-do-mes-marcos-souza-costa-12312312312.pdf")
  })
  it("omite partes vazias", () => {
    expect(buildPdfFileName("Contrato.docx", f, { nome_cliente: "Ana", cpf_cliente: "" })).toBe(
      "contrato-ana.pdf",
    )
    expect(buildPdfFileName("Contrato.docx", f, {})).toBe("contrato.pdf")
  })
  it("modelo sem campo de nome nem CPF fica só com o nome do documento", () => {
    expect(buildPdfFileName("Aviso.docx", fields("data", "texto"), { data: "x" })).toBe("aviso.pdf")
  })
})

describe("nomes de campo variados (regressão)", () => {
  const pick = (names: string[], values: Record<string, string> = {}) => {
    const f = names.map(toField)
    return [pickClientNameField(f)?.name ?? null, pickCpfField(f, values)?.name ?? null]
  }
  it.each([
    [["cliente_nome", "cliente_cpf"], ["cliente_nome", "cliente_cpf"]],
    [["nome_cliente", "numero_cpf"], ["nome_cliente", "numero_cpf"]],
    [["nomecliente", "cpfcliente"], ["nomecliente", "cpfcliente"]],
    [["nm_cliente", "nr_cpf"], ["nm_cliente", "nr_cpf"]],
    [["Nome do Cliente", "CPF do Cliente"], ["Nome do Cliente", "CPF do Cliente"]],
    [["nome", "CPF"], ["nome", "CPF"]],
  ])("%j", (names, expected) => {
    expect(pick(names)).toEqual(expected)
  })

  it("acha o CPF pelo valor quando o nome do campo não diz nada", () => {
    expect(pick(["nome_cliente", "documento"], { documento: "123.123.123-12" })[1]).toBe("documento")
    expect(pick(["nome_cliente", "documento"], { documento: "abc" })[1]).toBeNull()
  })

  it("escolha manual vale mais que a automática", () => {
    const f = ["nome_empresa", "nome_cliente", "cpf"].map(toField)
    const values = { nome_empresa: "Acme", nome_cliente: "Ana", cpf: "12345678901" }
    expect(buildPdfFileName("Doc.docx", f, values)).toBe("doc-ana-12345678901.pdf")
    expect(buildPdfFileName("Doc.docx", f, values, { nameField: "nome_empresa" })).toBe(
      "doc-acme-12345678901.pdf",
    )
    expect(buildPdfFileName("Doc.docx", f, values, { nameField: null, cpfField: null })).toBe("doc.pdf")
  })
})

describe("texto para o Telegram", () => {
  const campos = fields("nome_cliente")
  it("junta documento e cliente", () => {
    expect(buildTelegramText("mandado de intimacao.docx", campos, { nome_cliente: "  Ana   Souza " })).toBe(
      "mandado de intimacao - Ana Souza",
    )
  })
  it("sem cliente preenchido, só o documento", () => {
    expect(buildTelegramText("termo.docx", campos, { nome_cliente: "" })).toBe("termo")
  })
  it("sempre leva o nome do agente quando preenchido", () => {
    const comAgente = fields("nome_cliente", "nome_agente", "nome_agente_maiusculo")
    expect(
      buildTelegramText("termo.docx", comAgente, {
        nome_cliente: "Ana Souza",
        nome_agente: "Gabriel Carneiro de Oliveira",
        nome_agente_maiusculo: "GABRIEL CARNEIRO DE OLIVEIRA",
      }),
    ).toBe("termo - Ana Souza - Gabriel Carneiro de Oliveira")
    expect(buildTelegramText("termo.docx", comAgente, { nome_cliente: "Ana Souza", nome_agente: "" })).toBe("termo - Ana Souza")
  })
})
