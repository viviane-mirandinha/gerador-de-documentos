import { describe, expect, it } from "vitest"

import { autoFillValue, inspectDateName, type AutoFill } from "@/lib/autofill"
import { inferFieldType, toField } from "@/lib/fields"

// 13/10/2026 18:45 em Brasília (UTC-3)
const NOW = new Date("2026-10-13T21:45:00Z")

describe("preenchimento automático por nome", () => {
  const cases: Array<[string, AutoFill]> = [
    ["data", "date"],
    ["Data", "date"],
    ["data_hoje", "date"],
    ["data_atual", "date"],
    ["data_emissao", "date"],
    ["data_assinatura", "date"],
    ["dataAtual", "date"],
    ["hoje", "date"],
    ["data_por_extenso", "longdate"],
    ["data_extenso", "longdate"],
    ["dataporextenso", "longdate"],
    ["DataPorExtenso", "longdate"],
    ["data-por-extenso", "longdate"],
    ["data_por_extencso", "longdate"], // errado
    ["data_por_estenso", "longdate"], // errado
    ["data_porextenso_hoje", "longdate"],
    ["dta_por_extenso", "longdate"], // errado
    ["data_e_hora", "datetime"],
    ["dataehora", "datetime"],
    ["data_hora", "datetime"],
    ["DataEHora", "datetime"],
    ["data_e_horario", "datetime"],
    ["data_e_ora", "datetime"], // errado
    ["date_time", "datetime"],
    ["agora", "datetime"],
    ["hora", "time"],
    ["horario", "time"],
  ]
  it.each(cases)("%s → %s", (name, kind) => {
    expect(inspectDateName(name).autoFill).toBe(kind)
  })

  it("não preenche datas que não são 'hoje'", () => {
    for (const name of ["data_nascimento", "data_pagamento", "data_vencimento", "data_inicio", "data_do_evento"]) {
      const info = inspectDateName(name)
      expect(info.isDate).toBe(true)
      expect(info.autoFill).toBeNull()
    }
  })

  it("não confunde com outras palavras", () => {
    for (const name of ["dados", "dados_cliente", "database", "nome_completo", "cidade", "valor_total", "senhora", "dia"]) {
      expect(inspectDateName(name).autoFill).toBeNull()
      expect(inspectDateName(name).isDate).toBe(false)
    }
  })

  it("campos de data viram tipo date (inclusive com erro de digitação)", () => {
    expect(inferFieldType("data_nascimento")).toBe("date")
    expect(inferFieldType("dta_nascimento")).toBe("date")
    expect(toField("data_por_extenso")).toMatchObject({ type: "date", autoFill: "longdate" })
    expect(toField("hora").type).toBe("text")
  })

  it("gera os valores no horário de Brasília", () => {
    expect(autoFillValue("date", NOW)).toBe("13/10/2026")
    expect(autoFillValue("datetime", NOW)).toBe("13/10/2026 18:45")
    expect(autoFillValue("longdate", NOW)).toBe("13 de Outubro de 2026")
    expect(autoFillValue("time", NOW)).toBe("18:45")
  })
})
