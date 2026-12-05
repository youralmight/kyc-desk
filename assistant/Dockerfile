# Build context: the kyc-desk directory (the image needs ../KNOWLEDGE.md), e.g.
#   docker build -f assistant/Dockerfile -t kyc-assistant .
FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    EVE_TELEMETRY_DISABLED=1 \
    KNOWLEDGE_PATH=/app/KNOWLEDGE.md
COPY assistant/package.json assistant/package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY assistant/tsconfig.json ./
COPY assistant/agent ./agent
COPY KNOWLEDGE.md ./KNOWLEDGE.md
RUN npx eve build
EXPOSE 3000
# eve's durable run state lives in /app/.eve/.workflow-data (mount volumes/assistant there).
CMD ["./node_modules/.bin/eve", "start", "--host", "0.0.0.0"]
