# Imagem para rodar o Gerador de PDF online (Railway, Fly.io, VPS...).
# Instala o LibreOffice, que é quem converte o .docx em PDF.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      libreoffice-writer \
      fontconfig fonts-liberation fonts-dejavu-core fonts-crosextra-carlito fonts-crosextra-caladea \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependências primeiro (aproveita o cache quando só o código muda).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile

COPY . .
RUN pnpm build && mkdir -p config

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS=--max-old-space-size=192

# O Railway define PORT sozinho; o script abaixo grava a senha e sobe o app.
CMD ["node", "scripts/online-start.mjs"]
