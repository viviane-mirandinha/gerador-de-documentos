/**
 * Nomes e sobrenomes que chegam sem acento (muito comum em mensagens e cadastros) mas que em português só se
 * escrevem com til, cedilha ou acento: "Guimaraes" → "Guimarães". É uma lista fechada, sem adivinhar: só entram
 * palavras que NUNCA são escritas sem a marca. Nomes que existem das duas formas (Marcia/Márcia, Jose/José,
 * Moraes/Moraes...) ficam de fora de propósito, porque o documento tem que sair como o cliente se escreve.
 */
const ACCENTED: Record<string, string> = {
  // til
  joao: "João",
  sebastiao: "Sebastião",
  adao: "Adão",
  simao: "Simão",
  estevao: "Estevão",
  cristovao: "Cristóvão",
  leao: "Leão",
  pinhao: "Pinhão",
  sao: "São",
  magalhaes: "Magalhães",
  guimaraes: "Guimarães",
  simoes: "Simões",
  camoes: "Camões",
  conceicao: "Conceição",
  assuncao: "Assunção",
  // cedilha
  goncalves: "Gonçalves",
  goncalo: "Gonçalo",
  lourenco: "Lourenço",
  mendonca: "Mendonça",
  braganca: "Bragança",
  vilaca: "Vilaça",
  marcal: "Marçal",
  calcada: "Calçada",
  caicara: "Caiçara",
  esperanca: "Esperança",
  graca: "Graça",
}

/** Tira acentos e põe em minúsculas, para achar a palavra na lista. */
function fold(word: string): string {
  return word
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase("pt-BR")
}

/** Copia o jeito de escrever do original: TUDO MAIÚSCULO, Inicial maiúscula ou tudo minúsculo. */
function matchCase(original: string, accented: string): string {
  if (original === original.toLocaleUpperCase("pt-BR") && original.length > 1) return accented.toLocaleUpperCase("pt-BR")
  if (original === original.toLocaleLowerCase("pt-BR")) return accented.toLocaleLowerCase("pt-BR")
  return accented
}

/**
 * Devolve o nome com acento/til/cedilha nas palavras da lista que vieram sem. Palavra que já tem qualquer
 * acento fica como está (a pessoa que escreveu sabia o que queria).
 */
export function restoreAccents(name: string): string {
  return name.replace(/[\p{L}]+/gu, (word) => {
    if (/[^\u0000-\u007f]/.test(word)) return word
    const found = ACCENTED[fold(word)]
    return found ? matchCase(word, found) : word
  })
}
