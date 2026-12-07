# Build context: the kyc-desk directory (the image needs POLICY.md and HANDOFF.md), e.g.
#   docker build -f desk/Dockerfile -t kyc-desk-desk .
FROM node:24-slim
WORKDIR /app
COPY desk/package.json desk/package-lock.json ./
RUN npm ci --omit=dev
COPY desk/src src
COPY desk/public public
COPY POLICY.md HANDOFF.md policy/
ENV PORT=3000 DATA_DIR=/data POLICY_DIR=/app/policy
CMD ["node", "src/server.ts"]
