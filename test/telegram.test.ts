import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { MAX_CAPTION, readTelegramConfig, sendPdfToTelegram } from "@/lib/telegram"

describe("configuração do Telegram", () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "tg-test-"))
    process.env.TELEGRAM_FILE = path.join(dir, "tg.dat")
  })
  afterEach(async () => {
    delete process.env.TELEGRAM_FILE
    await rm(dir, { recursive: true, force: true })
  })

  it("devolve null sem arquivo ou com arquivo incompleto/ilegível", async () => {
    expect(await readTelegramConfig()).toBeNull()
    await writeFile(process.env.TELEGRAM_FILE!, "não é json")
    expect(await readTelegramConfig()).toBeNull()
    await writeFile(process.env.TELEGRAM_FILE!, JSON.stringify({ apiId: 1, apiHash: "x" }))
    expect(await readTelegramConfig()).toBeNull()
  })

  it("lê a configuração completa", async () => {
    const config = { apiId: 12345, apiHash: "abc", session: "s", chatId: "me", chatTitle: "Mensagens salvas" }
    await writeFile(process.env.TELEGRAM_FILE!, JSON.stringify(config))
    expect(await readTelegramConfig()).toEqual(config)
  })

  it("recusa legenda maior que o limite do Telegram, sem conectar", async () => {
    const config = { apiId: 1, apiHash: "a", session: "s", chatId: "me", chatTitle: "x" }
    await expect(sendPdfToTelegram(config, Buffer.from("%PDF"), "a.pdf", "x".repeat(MAX_CAPTION + 1))).rejects.toThrow(
      /1024/,
    )
  })
})
