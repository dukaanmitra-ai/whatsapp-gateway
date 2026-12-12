# Multi-stage production Dockerfile for DukaanMitra WhatsApp Gateway
# Stage 1: Build TypeScript service -> dist/gateway.js
FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Stage 2: Slim non-root production runtime
FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS production
WORKDIR /app

ENV NODE_ENV=production
ENV OPENWA_PORT=2785

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY contracts ./contracts

RUN mkdir -p /app/data && chown -R node:node /app

USER node

EXPOSE 2785

CMD ["node", "dist/gateway.js"]
