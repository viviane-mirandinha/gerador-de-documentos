// Constantes do documento automático que a tela também usa (sem nada do servidor aqui).
export const DEFAULT_AGENT = "Gabriel Carneiro de Oliveira"
export const DEFAULT_TEMPLATE = "confidencialidade.docx"
export const MAX_AGENT_LENGTH = 80

/** Um agente que pode sair no documento: o nome completo e, se quiser, palavras que também o escolhem. */
export interface AgentDef {
  name: string
  /** Palavras que, em qualquer lugar da mensagem (menos no nome do cliente), escolhem este agente. */
  words: string[]
}

/** Valem enquanto a configuração não tiver uma lista própria. */
export const DEFAULT_AGENTS: AgentDef[] = [
  { name: "Patrícia Costa Ferreira", words: [] },
  { name: "Alice Aquino Zanin", words: ["alice"] },
]
export const MAX_AGENTS = 20
export const MAX_AGENT_WORDS = 10
