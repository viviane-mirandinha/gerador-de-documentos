import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { MAX_CAPTION, parseUsername, readTelegramConfig, sendPdfToTelegram } from "@/lib/telegram"
import { parseDestinations } from "@/lib/telegram-destinations"
import { readDestinations, saveAccessHash, writeDestinations } from "@/lib/telegram-store"

describe("configuração do Telegram", () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "tg-test-"))
    process.env.TELEGRAM_FILE = path.join(dir, "tg.dat")
    process.env.TELEGRAM_DESTINATIONS_FILE = path.join(dir, "sub", "destinos.json")
  })
  afterEach(async () => {
    delete process.env.TELEGRAM_FILE
    delete process.env.TELEGRAM_DESTINATIONS_FILE
    await rm(dir, { recursive: true, force: true })
  })

  it("devolve null sem arquivo ou com arquivo incompleto/ilegível", async () => {
    expect(await readTelegramConfig()).toBeNull()
    await writeFile(process.env.TELEGRAM_FILE!, "não é json")
    expect(await readTelegramConfig()).toBeNull()
    await writeFile(process.env.TELEGRAM_FILE!, JSON.stringify({ apiId: 1, apiHash: "x" }))
    expect(await readTelegramConfig()).toBeNull()
  })

  it("lê a sessão, com ou sem o chat antigo", async () => {
    await writeFile(process.env.TELEGRAM_FILE!, JSON.stringify({ apiId: 12345, apiHash: "abc", session: "s" }))
    expect(await readTelegramConfig()).toMatchObject({ apiId: 12345, session: "s", chatId: undefined })
  })

  it("recusa legenda maior que o limite do Telegram, sem conectar", async () => {
    const config = { apiId: 1, apiHash: "a", session: "s" }
    const chat = { id: "me", title: "x", kind: "saved" as const }
    await expect(
      sendPdfToTelegram(config, chat, Buffer.from("%PDF"), "a.pdf", "x".repeat(MAX_CAPTION + 1)),
    ).rejects.toThrow(/1024/)
  })

  it("sem arquivo de destinos, o chat único antigo vira um destino", async () => {
    const config = { apiId: 1, apiHash: "a", session: "s", chatId: "me", chatTitle: "Mensagens salvas" }
    expect(await readDestinations(config)).toMatchObject([{ label: "Mensagens salvas", color: "azul", chat: { id: "me" } }])
    expect(await readDestinations({ apiId: 1, apiHash: "a", session: "s" })).toEqual([])
  })

  it("grava e relê os destinos", async () => {
    const saved = await writeDestinations([
      { id: "a1", label: "João", color: "esmeralda", chat: { id: "123", title: "João Silva", kind: "user" } },
      { id: "b2", label: "Maria", color: "violeta", chat: { id: "-1001234", title: "Equipe", kind: "group", username: "equipe_x" } },
    ])
    expect(saved).toHaveLength(2)
    expect(await readDestinations()).toEqual(saved)
  })

  it("guarda a chave de acesso nova só quando ela mudou", async () => {
    await writeDestinations([
      { id: "a1", label: "João", color: "azul", chat: { id: "123", title: "João", kind: "user", accessHash: "111" } },
    ])
    await saveAccessHash("a1", undefined)
    await saveAccessHash("nao-existe", "999")
    expect((await readDestinations())[0].chat.accessHash).toBe("111")
    await saveAccessHash("a1", "222")
    expect((await readDestinations())[0].chat.accessHash).toBe("222")
  })
})

describe("destinos", () => {
  const ok = { label: "João", color: "azul", chat: { id: "123", title: "João", kind: "user" } }

  it("limpa o nome e cria o id que faltar", () => {
    const [d] = parseDestinations([{ ...ok, label: "  João   Silva " }])
    expect(d.label).toBe("João Silva")
    expect(d.id).toMatch(/^[\w-]+$/)
  })

  it("mantém a chave de acesso válida e descarta a inválida", () => {
    const [a] = parseDestinations([{ ...ok, chat: { ...ok.chat, accessHash: "-5551234567890123456" } }])
    expect(a.chat.accessHash).toBe("-5551234567890123456")
    const [b] = parseDestinations([{ ...ok, chat: { ...ok.chat, accessHash: "x; drop" } }])
    expect(b.chat.accessHash).toBeUndefined()
  })

  it.each([
    [[{ ...ok, label: " " }], /nome/],
    [[{ ...ok, color: "neon" }], /cor/],
    [[{ ...ok, chat: { ...ok.chat, id: "abc" } }], /inválido/],
    [[ok, { ...ok, label: "joão" }], /mais de uma vez/],
    [[{ ...ok, label: "x".repeat(31) }], /passa de/],
    [{}, /inválido/],
  ])("recusa %j", (input, message) => {
    expect(() => parseDestinations(input)).toThrow(message)
  })
})

describe("@usuário", () => {
  it.each([
    ["@equipe_x", "equipe_x"],
    ["equipe_x", "equipe_x"],
    ["t.me/equipe_x", "equipe_x"],
    ["https://t.me/equipe_x/", "equipe_x"],
  ])("aceita %s", (query, username) => {
    expect(parseUsername(query)).toBe(username)
  })

  it("recusa convite privado e texto solto", () => {
    expect(() => parseUsername("https://t.me/+AbCdEf123")).toThrow(/convite/)
    expect(() => parseUsername("t.me/joinchat/AAAA")).toThrow(/convite/)
    expect(() => parseUsername("dois nomes")).toThrow(/@usuário/)
  })
})
