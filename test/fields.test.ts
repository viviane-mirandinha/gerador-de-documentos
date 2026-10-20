import { describe, expect, it } from "vitest"

import { inferFieldType, labelFor } from "@/lib/fields"
import { brasiliaDate, brasiliaDateTime, brasiliaLongDate } from "@/lib/brasilia"
import { formatCnpj, formatCpf, formatCurrency, formatDate } from "@/lib/format"

describe("inferFieldType", () => {
  it.each([
    ["data_nascimento", "date"],
    ["data", "date"],
    ["valor_total", "currency"],
    ["cpf_cliente", "cpf"],
    ["cnpj", "cnpj"],
    ["texto_clausula", "textarea"],
    ["endereco_cliente", "textarea"],
    ["Endereço", "textarea"],
    ["observação_final", "textarea"],
    ["nome_completo", "text"],
    ["cidade", "text"],
  ])("%s → %s", (name, type) => {
    expect(inferFieldType(name)).toBe(type)
  })
})

describe("labelFor", () => {
  it("transforma o nome em rótulo legível", () => {
    expect(labelFor("nome_completo")).toBe("Nome completo")
    expect(labelFor("data-nascimento")).toBe("Data nascimento")
    expect(labelFor("valorTotal")).toBe("Valor Total")
    expect(labelFor("cpf")).toBe("CPF")
    expect(labelFor("cpf_contratante")).toBe("CPF contratante")
    expect(labelFor("endereco_cliente")).toBe("Endereço cliente")
    expect(labelFor("Observação")).toBe("Observação")
  })
})

describe("formatDate", () => {
  it("converte ISO para dd/mm/aaaa", () => {
    expect(formatDate("2026-10-13")).toEqual({ text: "13/10/2026", valid: true })
  })
  it("deixa data, data e hora e por extenso como digitado", () => {
    expect(formatDate("13/10/2026").text).toBe("13/10/2026")
    expect(formatDate(" 13/10/2026 18:45 ").text).toBe("13/10/2026 18:45")
    expect(formatDate("13 de outubro de 2026")).toEqual({
      text: "13 de outubro de 2026",
      valid: true,
    })
  })
  it("vazio sai em branco", () => {
    expect(formatDate("  ")).toEqual({ text: "", valid: true })
  })
})

describe("data de Brasília", () => {
  // 2026-10-14 01:30 UTC = 13/10/2026 22:30 em Brasília (UTC-3)
  const instant = new Date("2026-10-14T01:30:00Z")
  it("usa o fuso de Brasília, não o do computador", () => {
    expect(brasiliaDate(instant)).toBe("13/10/2026")
    expect(brasiliaDateTime(instant)).toBe("13/10/2026 22:30")
    expect(brasiliaLongDate(instant)).toBe("13 de Outubro de 2026")
  })
  it("meia-noite aparece como 00:00 e dia sem zero à esquerda por extenso", () => {
    const midnight = new Date("2026-03-05T03:00:00Z") // 00:00 em Brasília
    expect(brasiliaDateTime(midnight)).toBe("05/03/2026 00:00")
    expect(brasiliaLongDate(midnight)).toBe("5 de Março de 2026")
  })
})

describe("formatCurrency", () => {
  it.each([
    ["1234,56", "R$ 1.234,56"],
    ["1.234,56", "R$ 1.234,56"],
    ["1234.56", "R$ 1.234,56"],
    ["1234", "R$ 1.234,00"],
    ["1.234", "R$ 1.234,00"],
    ["1.234.567,8", "R$ 1.234.567,80"],
    ["0,5", "R$ 0,50"],
    ["R$ 10", "R$ 10,00"],
    ["12.5", "R$ 12,50"],
    ["1000000", "R$ 1.000.000,00"],
  ])("%s → %s", (input, expected) => {
    expect(formatCurrency(input)).toEqual({ text: expected, valid: true })
  })
  it("mantém o texto quando não é número", () => {
    expect(formatCurrency("dez reais")).toEqual({ text: "dez reais", valid: false })
    expect(formatCurrency("1,234,5").valid).toBe(false)
  })
})

describe("formatCpf / formatCnpj", () => {
  it("aplica a máscara", () => {
    expect(formatCpf("12345678901").text).toBe("123.456.789-01")
    expect(formatCpf("123.456.789-01").text).toBe("123.456.789-01")
    expect(formatCnpj("12345678000195").text).toBe("12.345.678/0001-95")
  })
  it("avisa quando faltam dígitos", () => {
    expect(formatCpf("1234").valid).toBe(false)
    expect(formatCnpj("123").valid).toBe(false)
  })
})
