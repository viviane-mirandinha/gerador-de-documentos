import { describe, expect, it } from "vitest"

import { AppError } from "@/lib/errors"
import { assertDocx, extractFields, renderDocx } from "@/lib/template"

import { docxText, docxXml, makeDocx } from "./helpers/make-docx"

function names(docx: Buffer): string[] {
  return extractFields(docx).map((f) => f.name)
}

describe("extractFields", () => {
  it("acha campos na ordem em que aparecem", () => {
    const docx = makeDocx(["Contrato de {{nome_completo}}", "Em {{data_assinatura}}, valor {{valor_total}}"])
    expect(names(docx)).toEqual(["nome_completo", "data_assinatura", "valor_total"])
  })

  it("junta tags quebradas em vários runs do XML", () => {
    const docx = makeDocx([["Olá {", "{nome_", "completo", "}", "}!"], ["{{ cpf_cliente }}"]])
    expect(names(docx)).toEqual(["nome_completo", "cpf_cliente"])
  })

  it("não repete campo que aparece várias vezes", () => {
    const docx = makeDocx(["{{nome}} e {{cidade}}", "{{nome}} de novo", "{{cidade}}"])
    expect(names(docx)).toEqual(["nome", "cidade"])
  })

  it("lê campos de cabeçalho depois do corpo", () => {
    const docx = makeDocx(["Corpo {{nome}}"], { header: ["Empresa {{empresa}}"] })
    expect(names(docx)).toEqual(["nome", "empresa"])
  })

  it("avisa quando não há campos", () => {
    const docx = makeDocx(["Documento sem nenhum campo."])
    expect(() => extractFields(docx)).toThrowError(AppError)
    try {
      extractFields(docx)
    } catch (e) {
      expect((e as AppError).code).toBe("no_fields")
    }
  })

  it("explica tag mal fechada dizendo qual é", () => {
    const docx = makeDocx(["Olá {{nome_completo, tudo bem?"])
    try {
      extractFields(docx)
      throw new Error("deveria falhar")
    } catch (e) {
      expect(e).toBeInstanceOf(AppError)
      expect((e as AppError).code).toBe("template_syntax")
      expect((e as AppError).message).toContain("nome_completo")
    }
  })

  it("recusa listas e condicionais", () => {
    const docx = makeDocx(["{{#itens}}{{nome}}{{/itens}}"])
    try {
      extractFields(docx)
      throw new Error("deveria falhar")
    } catch (e) {
      expect((e as AppError).code).toBe("unsupported_tags")
    }
  })
})

describe("renderDocx", () => {
  it("substitui, formata por tipo e preserva quebras de linha", () => {
    const docx = makeDocx([
      ["Nome: {{nom", "e}}"],
      "Nascimento: {{data_nascimento}}",
      "Valor: {{valor_total}}",
      "CPF: {{cpf}} CNPJ: {{cnpj_empresa}}",
      "Endereço: {{endereco}}",
      "De novo: {{nome}}",
    ])
    const { docx: out } = renderDocx(docx, {
      nome: "Maria & Silva",
      data_nascimento: "1990-02-05",
      valor_total: "1234,5",
      cpf: "12345678901",
      cnpj_empresa: "12345678000195",
      endereco: "Rua A, 1\nCentro",
    })
    const text = docxText(out)
    expect(text).toContain("Nome: Maria & Silva")
    expect(text).toContain("Nascimento: 05/02/1990")
    expect(text).toContain("Valor: R$ 1.234,50")
    expect(text).toContain("CPF: 123.456.789-01 CNPJ: 12.345.678/0001-95")
    expect(text).toContain("De novo: Maria & Silva")
    expect(docxXml(out)).toContain("<w:br/>")
  })

  it("campo vazio ou ausente sai em branco, nunca 'undefined'", () => {
    const docx = makeDocx(["A: [{{a}}] B: [{{b}}] C: [{{constructor}}]"])
    const text = docxText(renderDocx(docx, { a: "" }).docx)
    expect(text).toContain("A: [] B: [] C: []")
    expect(text).not.toContain("undefined")
  })
})

describe("assertDocx", () => {
  const zipBytes = makeDocx(["x {{a}}"])
  it("aceita .docx válido", () => {
    expect(() => assertDocx("modelo.docx", zipBytes)).not.toThrow()
  })
  it("recusa extensão errada", () => {
    expect(() => assertDocx("modelo.pdf", zipBytes)).toThrowError(AppError)
  })
  it("recusa conteúdo que não é ZIP", () => {
    expect(() => assertDocx("modelo.docx", Buffer.from("isto nao e um zip"))).toThrowError(AppError)
  })
  it("recusa arquivo grande demais", () => {
    const big = Buffer.alloc(20 * 1024 * 1024 + 1)
    big.write("PK\x03\x04")
    expect(() => assertDocx("grande.docx", big)).toThrowError(/20 MB/)
  })
  it("recusa ZIP que não é um documento do Word", () => {
    // ZIP válido (assinatura PK) sem word/document.xml
    const zip = Buffer.from(
      "UEsDBBQAAAAIAAAAAAAAAAAAAAAAAAAAAAAFAAAAYS50eHQDAFBLAQIUABQAAAAIAAAAAAAAAAAAAAAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAABhLnR4dFBLBQYAAAAAAQABADMAAAAjAAAAAAA=",
      "base64",
    )
    expect(() => extractFields(zip)).toThrowError(AppError)
  })
})
