import { describe, expect, it } from "vitest"

import { extractClient, findAgent, hasKeyword, isValidCpf, RequestTracker } from "@/lib/auto-request"

const SAMPLE = `NAME: Marcia Campos
CPF : 52998224725
Location: AMARAL GAMA|CDM:JUREMA
Age:
Occupation:
Ph: 011996006249
Line 1 number: 203101
NOTE: MARCIA ZENDRON DE CAMPOS

Termo`

describe("palavra-chave", () => {
  it.each([
    ["Termo", true],
    ["termos", true],
    ["quero o TERMO de hoje", true],
    ["Confidencialidade", true],
    ["confidencialidade.", true],
    ["Terminal 5", false],
    ["determos", false],
    ["sem nada", false],
  ])("%s → %s", (text, expected) => {
    expect(hasKeyword(text)).toBe(expected)
  })
})

describe("CPF", () => {
  it("confere os dígitos verificadores", () => {
    expect(isValidCpf("52998224725")).toBe(true)
    expect(isValidCpf("52998224724")).toBe(false)
    expect(isValidCpf("11111111111")).toBe(false)
    expect(isValidCpf("123")).toBe(false)
  })
})

describe("extractClient", () => {
  it("lê o formato real: NAME, CPF com espaço antes dos dois pontos, e usa o nome mais completo do NOTE", () => {
    const out = extractClient([SAMPLE])
    expect(out.problems).toEqual([])
    expect(out.cpf).toBe("52998224725")
    // NOTE tem o mesmo primeiro nome e é mais completo, e vem em maiúsculas: vira nome próprio.
    expect(out.name).toBe("Marcia Zendron de Campos")
  })

  it("sem NOTE, usa o NAME", () => {
    const out = extractClient(["NAME: Marcia Campos\nCPF: 529.982.247-25\nTermo"])
    expect(out.name).toBe("Marcia Campos")
    expect(out.cpf).toBe("52998224725")
  })

  it("NOTE com outro nome (primeiro nome diferente) é ignorado", () => {
    expect(extractClient(["NAME: Marcia Campos\nCPF: 52998224725\nNOTE: ANA PAULA DE SOUZA SILVA"]).name).toBe(
      "Marcia Campos",
    )
  })

  it("NOTE que não é nome (ou não é mais completo) é ignorado", () => {
    expect(extractClient(["NAME: Marcia Zendron Campos\nCPF: 52998224725\nNOTE: Marcia Campos"]).name).toBe(
      "Marcia Zendron Campos",
    )
    expect(extractClient(["NAME: Marcia Campos\nCPF: 52998224725\nNOTE: cliente pediu urgência 123"]).name).toBe(
      "Marcia Campos",
    )
  })

  it("nome todo em maiúsculas vira nome próprio, com preposições em minúsculas", () => {
    expect(extractClient(["NAME: JOÃO DA SILVA ARAÚJO\nCPF: 52998224725"]).name).toBe("João da Silva Araújo")
  })

  it("sem rótulos: acha o CPF solto e o nome numa linha", () => {
    const out = extractClient(["Marcia Campos 529.982.247-25 termo"])
    expect(out.name).toBe("Marcia Campos")
    expect(out.cpf).toBe("52998224725")
  })

  it("não confunde saudação com nome nem telefone com CPF", () => {
    const out = extractClient(["Boa tarde\nPh: 11996006249\ntermo"])
    expect(out.name).toBeUndefined()
    expect(out.cpf).toBeUndefined()
    expect(out.problems).toHaveLength(2)
  })

  it.each([
    ["CPF inválido", "NAME: Ana Souza\nCPF: 52998224724", /inválido/],
    ["CPF curto", "NAME: Ana Souza\nCPF: 12345", /11 dígitos/],
    ["dois CPFs", "NAME: Ana Souza\nCPF: 52998224725\nCPF: 11144477735", /mais de um/],
    ["nome incompleto", "NAME: Ana\nCPF: 52998224725", /incompleto/],
    ["nome com números", "NAME: Ana 2 Souza\nCPF: 52998224725", /caracteres/],
  ])("recusa e explica: %s", (_, text, problem) => {
    const out = extractClient([text])
    expect(out.name === undefined || out.cpf === undefined).toBe(true)
    expect(out.problems.join(" ")).toMatch(problem)
  })
})

describe("consulta de CPF completa", () => {
  it("usa só o primeiro CPF da mensagem (ignora vizinhos)", () => {
    const text = `🔍 CONSULTA CPF COMPLETA
👤 DADOS PESSOAIS
• Nome: MARIA EXEMPLO SILVA
• CPF: 529.982.247-25
👨‍👩‍👧 FILIAÇÃO
• Mãe: ANA EXEMPLO SILVA
🏘️ VIZINHOS (2)
1. VIZINHO UM TESTE
   CPF: 111.444.777-35 | RUA A, 10
2. VIZINHO DOIS TESTE
   CPF: 390.533.447-05 | RUA A, 20`
    const out = extractClient([text, "Termo"])
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Maria Exemplo Silva")
    expect(out.cpf).toBe("52998224725")
  })
})

describe("RequestTracker (janela de 1 minuto)", () => {
  const T0 = 1_000_000

  it("gera quando tudo vem numa mensagem só", () => {
    const tracker = new RequestTracker()
    expect(tracker.add({ id: 1, at: T0, text: SAMPLE })).toMatchObject({ triggerId: 1, cpf: "52998224725" })
  })

  it("dados primeiro, palavra-chave depois (até 1 minuto)", () => {
    const tracker = new RequestTracker()
    expect(tracker.add({ id: 1, at: T0, text: "NAME: Ana Souza\nCPF: 52998224725" })).toBeNull()
    expect(tracker.add({ id: 2, at: T0 + 59_000, text: "termo" })).toMatchObject({ triggerId: 2, name: "Ana Souza" })
  })

  it("palavra-chave primeiro, dados depois (até 1 minuto)", () => {
    const tracker = new RequestTracker()
    expect(tracker.add({ id: 1, at: T0, text: "confidencialidade" })).toBeNull()
    expect(tracker.add({ id: 2, at: T0 + 40_000, text: "NAME: Ana Souza\nCPF: 52998224725" })).toMatchObject({
      triggerId: 1,
    })
  })

  it("passou de 1 minuto: não junta, e avisa o que faltou uma vez só", () => {
    const tracker = new RequestTracker()
    tracker.add({ id: 1, at: T0, text: "termo" })
    expect(tracker.add({ id: 2, at: T0 + 61_000, text: "NAME: Ana Souza\nCPF: 52998224725" })).toBeNull()
    const failures = tracker.sweep(T0 + 62_000)
    expect(failures).toHaveLength(1)
    expect(failures[0].problems.join(" ")).toMatch(/nome/)
    expect(tracker.sweep(T0 + 90_000)).toEqual([])
  })

  it("não espera para avisar antes do fim da janela", () => {
    const tracker = new RequestTracker()
    tracker.add({ id: 1, at: T0, text: "termo" })
    expect(tracker.sweep(T0 + 30_000)).toEqual([])
  })

  it("cada mensagem serve a um pedido só (sem documento em dobro)", () => {
    const tracker = new RequestTracker()
    expect(tracker.add({ id: 1, at: T0, text: SAMPLE })).not.toBeNull()
    expect(tracker.add({ id: 2, at: T0 + 5_000, text: "termo" })).toBeNull()
  })

  it("dois clientes seguidos geram dois pedidos", () => {
    const tracker = new RequestTracker()
    const a = tracker.add({ id: 1, at: T0, text: "NAME: Ana Souza\nCPF: 52998224725\ntermo" })
    const b = tracker.add({ id: 2, at: T0 + 10_000, text: "NAME: Beto Lima\nCPF: 11144477735\ntermo" })
    expect(a?.name).toBe("Ana Souza")
    expect(b?.name).toBe("Beto Lima")
  })
})

const LOG_SAMPLE = `[29-Oct-26 10:07 AM] Line 2: NAME: Djalma Isao Makino
CPF : 52998224725
Location:
Age: 18021966
Occupation:
Ph: 011989659778
Line 1 number: 203102
NOTE:
[29-Oct-26 10:07 AM] Line 2: Termo
[29-Oct-26 10:07 AM] Line 2: Patrícia costa ferreira`

describe("mensagens coladas de log e agente", () => {
  it("lê o formato com '[data] Line 2:' na frente, e reconhece o agente na última linha", () => {
    const out = extractClient([LOG_SAMPLE])
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Djalma Isao Makino")
    expect(out.cpf).toBe("52998224725")
    expect(out.agent).toBe("Patrícia Costa Ferreira")
    expect(hasKeyword(LOG_SAMPLE)).toBe(true)
  })

  it("o nome do agente não é confundido com o nome do cliente (nem sem rótulo NAME)", () => {
    const out = extractClient(["52998224725\ntermo\nPatrícia costa ferreira"])
    expect(out.name).toBeUndefined()
    expect(out.agent).toBe("Patrícia Costa Ferreira")
  })

  it.each([
    ["Patrícia costa ferreira", "Patrícia Costa Ferreira"],
    ["PATRICIA COSTA FERREIRA", "Patrícia Costa Ferreira"],
    ["[29-Oct-26 10:07 AM] Line 2: patricia  costa ferreira.", "Patrícia Costa Ferreira"],
    ["Alice aquino zanin", "Alice Aquino Zanin"],
    ["ALICE AQUINO ZANIN", "Alice Aquino Zanin"],
    ["[29-Oct-26 10:07 AM] Line 2: alice  aquino zanin.", "Alice Aquino Zanin"],
    ["Alice", "Alice Aquino Zanin"],
    ["termo, alice", "Alice Aquino Zanin"],
    ["Alice Souza", "Alice Aquino Zanin"],
    ["Location: Alice", "Alice Aquino Zanin"],
    ["NAME: Alice Souza", undefined],
    ["NAME: Alice Souza\nNOTE: ALICE SOUZA DE LIMA", undefined],
    ["NAME: Maria Campos\nNOTE: Alice", "Alice Aquino Zanin"],
    ["NAME: Maria Campos\nNOTE: alice aquino zanin.", "Alice Aquino Zanin"],
    ["NAME: Maria Campos\nNOTE: pedido da alice", "Alice Aquino Zanin"],
    ["NAME: Alice Souza\nNOTE: Alice", "Alice Aquino Zanin"],
    ["NAME: Alice Souza\nNOTE: ALICE SOUZA DE LIMA\nAlice", "Alice Aquino Zanin"],
    ["Alicerce", undefined],
    ["Malice", undefined],
    ["Patrícia Souza", undefined],
    ["Maria da Silva", undefined],
    ["Patrícia costa ferreira disse oi", undefined],
  ])("findAgent(%s)", (text, expected) => {
    expect(findAgent(text)).toBe(expected)
  })

  it("Alice em qualquer lugar da mensagem escolhe o agente, sem atrapalhar nome e CPF do cliente", () => {
    const out = extractClient(["NAME: Ana Souza\nCPF: 52998224725\nTermo alice"])
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Ana Souza")
    expect(out.agent).toBe("Alice Aquino Zanin")
  })

  it("cliente que se chama Alice (no NAME) continua sendo o cliente, e não o agente", () => {
    const out = extractClient(["NAME: Alice Souza\nCPF: 52998224725\nTermo"])
    expect(out.name).toBe("Alice Souza")
    expect(out.agent).toBeUndefined()
  })

  it("NOTE: só Alice (ou o nome completo) é o agente; texto com o primeiro nome do cliente é o nome dele", () => {
    const bare = extractClient(["NAME: Maria Campos\nCPF: 52998224725\nNOTE: Alice\nTermo"])
    expect(bare.name).toBe("Maria Campos")
    expect(bare.agent).toBe("Alice Aquino Zanin")

    const full = extractClient(["NAME: Maria Campos\nCPF: 52998224725\nNOTE: ALICE AQUINO ZANIN\nTermo"])
    expect(full.name).toBe("Maria Campos")
    expect(full.agent).toBe("Alice Aquino Zanin")

    const client = extractClient(["NAME: Alice Souza\nCPF: 52998224725\nNOTE: ALICE SOUZA DE LIMA\nTermo"])
    expect(client.name).toBe("Alice Souza de Lima")
    expect(client.agent).toBeUndefined()
  })

  it("agente em mensagem separada, logo depois, entra no mesmo pedido se ainda não houve documento", () => {
    const tracker = new RequestTracker()
    expect(tracker.add({ id: 1, at: 0, text: "NAME: Ana Souza\nCPF: 52998224725" })).toBeNull()
    expect(tracker.add({ id: 2, at: 1000, text: "Patrícia costa ferreira" })).toBeNull()
    expect(tracker.add({ id: 3, at: 2000, text: "termo" })).toMatchObject({ agent: "Patrícia Costa Ferreira" })
  })
})
