import { describe, expect, it } from "vitest"

import { isNameCaseField, toProperName } from "@/lib/name-case"

describe("toProperName", () => {
  it.each([
    ["JOÃO DA SILVA ARAÚJO", "João da Silva Araújo"],
    ["MARIA DAS DORES E SOUZA", "Maria das Dores e Souza"],
    ["JOSÉ DOS SANTOS DE OLIVEIRA", "José dos Santos de Oliveira"],
    ["DA SILVA JOÃO", "Da Silva João"],
    ["ANA MARIA-CLARA D'ÁVILA", "Ana Maria-Clara D'Ávila"],
    ["PEDRO ALVARES II", "Pedro Alvares II"],
    ["  LUÍS   DO  CARMO ", "Luís do Carmo"],
  ])("%s → %s", (input, output) => {
    expect(toProperName(input)).toBe(output)
  })

  it.each(["João da Silva", "JOÃO da Silva", "joão da silva", "", "123", "   "])("deixa %j como está", (input) => {
    expect(toProperName(input)).toBeNull()
  })
})

describe("isNameCaseField", () => {
  it("só vale para nome_cliente", () => {
    expect(isNameCaseField("nome_cliente")).toBe(true)
    expect(isNameCaseField("Nome_Cliente")).toBe(true)
    expect(isNameCaseField("nome")).toBe(false)
    expect(isNameCaseField("nome_do_cliente")).toBe(false)
  })
})
