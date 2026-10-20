import { describe, expect, it } from "vitest"

import { planCopy, type CopyEnv } from "@/lib/clipboard"

const base: CopyEnv = { platform: "linux", desktop: "KDE", wayland: true, tools: {} }
const file = "/tmp/gerador-pdf-clipboard/contrato 2026.pdf"

describe("planCopy", () => {
  it("Windows usa Set-Clipboard com o caminho em variável (sem montar string)", () => {
    const plan = planCopy("C:\\x\\a.pdf", { ...base, platform: "win32" })
    expect(plan?.command).toBe("powershell.exe")
    expect(plan?.env).toEqual({ GPDF_FILE: "C:\\x\\a.pdf" })
    expect(plan?.args.join(" ")).not.toContain("a.pdf")
  })

  it("macOS usa osascript com o caminho como argumento", () => {
    const plan = planCopy(file, { ...base, platform: "darwin" })
    expect(plan?.command).toBe("osascript")
    expect(plan?.args.at(-1)).toBe(file)
  })

  it("Wayland usa wl-copy com text/uri-list e URL com espaço codificado", () => {
    const plan = planCopy(file, { ...base, tools: { "wl-copy": ["/usr/bin/wl-copy"] } })
    expect(plan?.command).toBe("/usr/bin/wl-copy")
    expect(plan?.args).toEqual(["--type", "text/uri-list"])
    expect(plan?.stdin).toBe("file:///tmp/gerador-pdf-clipboard/contrato%202026.pdf\n")
  })

  it("GNOME usa o formato próprio do gerenciador de arquivos", () => {
    const plan = planCopy(file, {
      ...base,
      desktop: "ubuntu:GNOME",
      tools: { "wl-copy": ["/usr/bin/wl-copy"] },
    })
    expect(plan?.args).toContain("x-special/gnome-copied-files")
    expect(plan?.stdin?.startsWith("copy\nfile://")).toBe(true)
  })

  it("X11 usa xclip, inclusive via flatpak-spawn --host", () => {
    const plan = planCopy(file, {
      ...base,
      wayland: false,
      tools: { xclip: ["/usr/bin/flatpak-spawn", "--host", "xclip"] },
    })
    expect(plan?.command).toBe("/usr/bin/flatpak-spawn")
    expect(plan?.args.slice(0, 2)).toEqual(["--host", "xclip"])
    expect(plan?.args).toContain("text/uri-list")
  })

  it("sem ferramenta no Linux devolve null", () => {
    expect(planCopy(file, base)).toBeNull()
  })
})
