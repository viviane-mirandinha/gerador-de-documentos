// Constantes do documento automático que a tela também usa (sem nada do servidor aqui).
export const DEFAULT_AGENT = "Gabriel Carneiro de Oliveira"
export const MAX_AGENT_LENGTH = 80

/** Um agente que pode sair no documento: o nome completo e, se quiser, palavras que também o escolhem. */
export interface AgentDef {
  name: string
  /** Palavras que, em qualquer lugar da mensagem (menos no nome do cliente), escolhem este agente. */
  words: string[]
}

/** Valem enquanto a configuração não tiver uma lista própria. Compartilhada entre todos os documentos. */
export const DEFAULT_AGENTS: AgentDef[] = [
  { name: "Patrícia Costa Ferreira", words: [] },
  { name: "Alice Aquino Zanin", words: ["alice"] },
]
export const MAX_AGENTS = 20
export const MAX_AGENT_WORDS = 10

export const MAX_PROFILE_NAME_LENGTH = 60
export const MAX_KEYWORD_LENGTH = 60
export const MAX_KEYWORDS_PER_PROFILE = 10
export const MAX_PROFILES = 10
export const MAX_FIELD_DEFAULTS = 40
export const MAX_FIELD_NAME_LENGTH = 100
export const MAX_FIELD_DEFAULT_LENGTH = 300

/**
 * Um documento automático: quando uma das `keywords` aparece junto com nome e CPF do cliente, gera este
 * `template` com `agent` como agente padrão (até outro agente reconhecido chegar numa mensagem). `fieldDefaults`
 * dá um valor de fábrica (por nome do campo do modelo) para o que não é nome, CPF, agente nem data automática.
 */
export interface DocumentProfile {
  id: string
  name: string
  keywords: string[]
  template: string
  agent: string
  fieldDefaults: Record<string, string>
}

/** Valem enquanto a configuração não tiver uma lista própria. */
export const DEFAULT_PROFILES: DocumentProfile[] = [
  {
    id: "termo",
    name: "Termo de confidencialidade",
    keywords: ["termo", "termos", "confidencialidade"],
    template: "confidencialidade.docx",
    agent: DEFAULT_AGENT,
    fieldDefaults: {},
  },
  {
    id: "autodeclaracao",
    name: "Autodeclaração financeira",
    keywords: ["autodeclaracao", "autodeclaracao financeira", "ficha financeira", "declaracao financeira"],
    template: "Autodeclaracao financeira.docx",
    agent: "Leonardo",
    fieldDefaults: {},
  },
]
