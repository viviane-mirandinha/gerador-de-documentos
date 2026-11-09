import { describe, expect, it } from "vitest"

import { extractClient, findAgent } from "@/lib/auto-request"
import { restoreAccents } from "@/lib/name-accents"

describe("restoreAccents", () => {
  it.each([
    ["Fernanda Guimaraes Andrade Faria", "Fernanda Guimarães Andrade Faria"],
    ["Joao Goncalves da Conceicao", "João Gonçalves da Conceição"],
    ["JOAO GONCALVES", "JOÃO GONÇALVES"],
    ["joao goncalves", "joão gonçalves"],
    ["Ana Lourenco Mendonca", "Ana Lourenço Mendonça"],
  ])("%s → %s", (input, expected) => {
    expect(restoreAccents(input)).toBe(expected)
  })

  it("deixa como está o que já tem acento e os nomes que existem das duas formas", () => {
    expect(restoreAccents("João Guimarães")).toBe("João Guimarães")
    expect(restoreAccents("Marcia Jose Moraes Antonio")).toBe("Marcia Jose Moraes Antonio")
  })

  it("não mexe em palavras que só contêm uma da lista", () => {
    expect(restoreAccents("Joaozinho Saoirse")).toBe("Joaozinho Saoirse")
  })
})

describe("dados com marcadores de lista", () => {
  it("lê Nome e CPF em linhas começadas por •", () => {
    const out = extractClient([
      "DADOS PESSOAIS\n• Nome: SONIA MARIA TAPIA\n• CPF: 036.004.008-00\n• Sexo: Feminino 👩\n• Signo: Leão ♌\n• Naturalidade: INVALIDO",
      "Termo",
    ])
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Sonia Maria Tapia")
    expect(out.cpf).toBe("03600400800")
  })
})

describe("formatação (negrito/itálico) e caracteres invisíveis", () => {
  it.each([
    "• **Nome:** SONIA MARIA TAPIA\n• **CPF:** 036.004.008-00",
    "• Nome: **SONIA MARIA TAPIA**\n• CPF: **036.004.008-00**",
    "*• Nome:* __SONIA MARIA TAPIA__\n`• CPF: 036.004.008-00`",
    "•​ Nome:​ SONIA MARIA TAPIA\n• CPF: 036.004.008-00",
  ])("lê nome e CPF de %j", (text) => {
    const out = extractClient([text, "**Termo**"])
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Sonia Maria Tapia")
    expect(out.cpf).toBe("03600400800")
  })
})

describe("agente com a palavra Agente na frente", () => {
  it.each([
    ["Agente Patrícia costa ferreira", "Patrícia Costa Ferreira"],
    ["agente: alice aquino zanin", "Alice Aquino Zanin"],
    ["[04-Nov-26 10:24 AM] Line 2: Agente Patrícia costa ferreira", "Patrícia Costa Ferreira"],
    ["**Agente** Patricia Costa Ferreira", "Patrícia Costa Ferreira"],
  ])("%s", (text, agent) => {
    expect(findAgent(text)).toBe(agent)
  })

  it("não confunde com outro nome", () => {
    expect(findAgent("Agente João da Silva")).toBeUndefined()
  })

  it("o CPF da mensagem de log não é afetado pela linha do agente", () => {
    const out = extractClient([
      "[04-Nov-26 10:24 AM] Line 2: NAME: NIVEA BENDINELLI\nCPF : 18542822803\nLocation: JOSE THOMAZ DE AQUINO 15\nNOTE:",
      "[04-Nov-26 10:24 AM] Line 2: Termo",
      "[04-Nov-26 10:24 AM] Line 2: Agente Patrícia costa ferreira",
    ])
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Nivea Bendinelli")
    expect(out.agent).toBe("Patrícia Costa Ferreira")
  })
})

describe("nome do pedido automático", () => {
  it("restaura o til do sobrenome vindo em maiúsculas sem acento", () => {
    const out = extractClient([
      "NAME: FERNANDA FARIA\nCPF : 13547684854\nNOTE: FERNANDA GUIMARAES ANDRADE FARIA\n\nR ADIB AUADA, 111\nTermo",
    ])
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Fernanda Guimarães Andrade Faria")
    expect(out.cpf).toBe("13547684854")
  })
})

describe("agentes configuráveis", () => {
  const agents = [
    { name: "Maria Souza Lima", words: ["maria", "mari"] },
    { name: "Carlos Dias", words: [] },
  ]

  it("reconhece o nome completo e as palavras extras da lista", () => {
    expect(findAgent("Agente Carlos Dias", agents)).toBe("Carlos Dias")
    expect(findAgent("pode ser a mari", agents)).toBe("Maria Souza Lima")
    expect(findAgent("Maria Souza Lima", agents)).toBe("Maria Souza Lima")
  })

  it("não reconhece quem saiu da lista", () => {
    expect(findAgent("Patrícia Costa Ferreira", agents)).toBeUndefined()
    expect(findAgent("alice", agents)).toBeUndefined()
    expect(findAgent("Patrícia Costa Ferreira", [])).toBeUndefined()
  })

  it("palavra com caracteres especiais não quebra", () => {
    expect(findAgent("fala a.b ok", [{ name: "X Y", words: ["a.b", "(("] }])).toBe("X Y")
  })

  it("a palavra extra não vale no nome do cliente", () => {
    const out = extractClient(["NAME: MARIA CLARA PINTO\nCPF: 036.004.008-00\nTermo"], agents)
    expect(out.agent).toBeUndefined()
    expect(out.name).toBe("Maria Clara Pinto")
  })
})

describe("nome puxado", () => {
  const base = (puxado: string, extra = "") =>
    `NAME: Sandra Amarilles\nCPF : 13643507852\nLocation: \nAge: 26748\nOccupation: \nPh: 011947856650\nLine 1 number: 203101\nnome puxado:${puxado}\nNOTE:${extra}\n\nTermo`

  it("vazio: vale o NAME", () => {
    const out = extractClient([base("")])
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Sandra Amarilles")
    expect(out.cpf).toBe("13643507852")
  })

  it("com o nome completo: vale o nome puxado", () => {
    expect(extractClient([base(" Sandra Amarilles Pereira")]).name).toBe("Sandra Amarilles Pereira")
  })

  it("em maiúsculas vira Nome Próprio e ganha acento", () => {
    expect(extractClient([base(" SANDRA AMARILLES GUIMARAES")]).name).toBe("Sandra Amarilles Guimarães")
  })

  it("de uma palavra só ou com caracteres estranhos: vale o NAME, sem reclamar", () => {
    for (const value of [" Sandra", " 1234 ###", " -"]) {
      const out = extractClient([base(value)])
      expect(out.problems).toEqual([])
      expect(out.name).toBe("Sandra Amarilles")
    }
  })

  it("manda mais que o NOTE", () => {
    expect(extractClient([base(" Sandra Amarilles Pereira", " SANDRA AMARILLES DA SILVA")]).name).toBe("Sandra Amarilles Pereira")
  })

  it("sem NAME, o nome puxado basta", () => {
    const out = extractClient(["CPF: 13643507852\nnome puxado: Sandra Amarilles Pereira\nTermo"])
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Sandra Amarilles Pereira")
  })

  it.each([
    "• **Nome puxado:** Sandra Amarilles Pereira",
    "[04-Nov-26 10:24 AM] Line 2: Nome_Puxado: Sandra Amarilles Pereira",
    "NOME PUXADO : Sandra Amarilles Pereira",
  ])("aceita %s", (line) => {
    expect(extractClient([`NAME: Sandra Amarilles\nCPF: 13643507852\n${line}\nTermo`]).name).toBe("Sandra Amarilles Pereira")
  })

  it("vindo numa mensagem separada, dentro da janela", () => {
    const out = extractClient(["NAME: Sandra Amarilles\nCPF: 13643507852\nTermo", "nome puxado: Sandra Amarilles Pereira"])
    expect(out.name).toBe("Sandra Amarilles Pereira")
  })

  it("Alice no nome puxado é a cliente, não o agente", () => {
    const out = extractClient(["NAME: Alice Souza\nCPF: 13643507852\nnome puxado: Alice Souza Lima\nTermo"])
    expect(out.agent).toBeUndefined()
    expect(out.name).toBe("Alice Souza Lima")
  })
})

describe("consulta de CPF colada (ícones em cada linha)", () => {
  const MSG = `🔍 CONSULTA CPF

👤 LUANA RODRIGUES DA SILVA
📋 CPF: 228.154.568-77
⚧ Feminino 👩
🎂 01/07/1986 (40 anos)
👩 Mãe: MARIA JOSE DE BARROS SILVA
💳 Score: 🟡 541
📞 (11) 95440-1752
🏠 SAO PAULO/SAO PAULO
🚗 Veículos: 2
🏢 Empresas/MEI: 2

📋 Dados completos abaixo...

Termo`

  it("pega o nome da linha 👤 e o CPF, sem confundir com a mãe", () => {
    const out = extractClient([MSG])
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Luana Rodrigues da Silva")
    expect(out.cpf).toBe("22815456877")
    expect(out.nameSource).toBe("name")
    expect(out.agent).toBeUndefined()
  })

  it("funciona com o prefixo de log e com o ícone sem a variação de emoji", () => {
    const out = extractClient([`[04-Nov-26 10:24 AM] Line 2: ${MSG.replace("👤", "👤\uFE0F")}`])
    expect(out.name).toBe("Luana Rodrigues da Silva")
  })

  it("Alice no nome da mãe não escolhe o agente", () => {
    const out = extractClient([MSG.replace("MARIA JOSE DE BARROS SILVA", "MARIA ALICE DE BARROS")])
    expect(out.agent).toBeUndefined()
  })

  it("mensagem com NAME: continua igual (sem ícone)", () => {
    expect(extractClient(["NAME: Sandra Amarilles\nCPF: 13643507852\nTermo"]).name).toBe("Sandra Amarilles")
  })
})

describe("parte do nome do agente", () => {
  const agents = [
    { name: "Patrícia Costa Ferreira", words: [] },
    { name: "Alice Aquino Zanin", words: ["alice"] },
    { name: "Gabriel Carneiro de Oliveira", words: [] },
  ]
  const message = [
    "NAME: MARIA DO ROSARIO BASILIO DA SILVA",
    "CPF : 25851621842",
    "Location: ",
    "Age: 19661115",
    "Occupation: ",
    "Ph: 011988239670",
    "Line 1 number: 203109",
    "nome puxado: Maria do Rosario Basilio da Silva",
    "NOTE:",
    "Termo",
    "Gabriel Carneiro",
  ].join("\n")

  it("mensagem com 'Gabriel Carneiro' escolhe o agente Gabriel e mantém o cliente", () => {
    const out = extractClient([message], agents)
    expect(out.problems).toEqual([])
    expect(out.name).toBe("Maria do Rosario Basilio da Silva")
    expect(out.cpf).toBe("25851621842")
    expect(out.agent).toBe("Gabriel Carneiro de Oliveira")
  })

  it.each([
    ["Gabriel Carneiro", "Gabriel Carneiro de Oliveira"],
    ["gabriel oliveira", "Gabriel Carneiro de Oliveira"],
    ["Agente Gabriel", "Gabriel Carneiro de Oliveira"],
    ["NAME: Ana Souza\nNOTE: Gabriel Carneiro", "Gabriel Carneiro de Oliveira"],
    ["Patrícia Costa", "Patrícia Costa Ferreira"],
    ["Carneiro Gabriel", undefined],
    ["Gabriel Souza", undefined],
    ["Gabriel Carneiro 123", undefined],
  ])("findAgent(%j)", (text, expected) => {
    expect(findAgent(text, agents)).toBe(expected)
  })

  it("não confunde com o nome do cliente", () => {
    const out = extractClient(["NAME: Gabriel Carneiro Souza\nCPF: 52998224725\nTermo\nGabriel Carneiro"], agents)
    expect(out.name).toBe("Gabriel Carneiro Souza")
    expect(out.agent).toBeUndefined()
  })
})
