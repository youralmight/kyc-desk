FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src src
COPY public public
ENV PORT=3000 DATA_DIR=/data
CMD ["node", "src/server.ts"]
