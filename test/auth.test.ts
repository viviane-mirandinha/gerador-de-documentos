import { describe, expect, it } from "vitest"

import { createSession, hashPassword, SESSION_MS, verifyPassword, verifySession } from "@/lib/auth"

const salt = "00112233445566778899aabbccddeeff"

describe("senha e sessão", () => {
  it("só aceita a senha certa", async () => {
    const record = { salt, hash: (await hashPassword("segredo", salt)).toString("hex") }
    expect(await verifyPassword("segredo", record)).toBe(true)
    expect(await verifyPassword("Segredo", record)).toBe(false)
    expect(await verifyPassword("", record)).toBe(false)
  })

  it("valida a sessão, recusa adulterada, vencida ou de outra senha", () => {
    const record = { salt, hash: "aa".repeat(32) }
    const other = { salt, hash: "bb".repeat(32) }
    const token = createSession(record, 1_000)
    expect(verifySession(token, record, 2_000)).toBe(true)
    expect(verifySession(token, record, 1_000 + SESSION_MS + 1)).toBe(false)
    expect(verifySession(token, other, 2_000)).toBe(false)
    expect(verifySession(`${Number(token.split(".")[0]) + 1}.${token.split(".")[1]}`, record, 2_000)).toBe(false)
    expect(verifySession(undefined, record)).toBe(false)
    expect(verifySession("lixo", record)).toBe(false)
  })
})
