# Builds the web client and the question bank, then runs the game server, which also serves the
# client.
#   docker build -t fermi-exchange .
#   docker run -p 8787:8787 -v fermi-exchange-data:/data fermi-exchange
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/client/package.json packages/client/
COPY packages/engine/package.json packages/engine/
COPY packages/league/package.json packages/league/
COPY packages/protocol/package.json packages/protocol/
COPY packages/server/package.json packages/server/
COPY packages/table/package.json packages/table/
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787 DATA_DIR=/data QUESTION_BANK=/app/bank.json
COPY package.json package-lock.json ./
COPY packages/server/package.json packages/server/
RUN npm ci --omit=dev --workspace packages/server && npm cache clean --force
COPY packages/engine packages/engine
COPY packages/protocol packages/protocol
COPY packages/table packages/table
COPY packages/server packages/server
COPY questions questions
COPY --from=build /app/packages/client/dist packages/client/dist
COPY --from=build /app/data/bank.json bank.json
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
CMD ["node", "packages/server/src/main.ts"]
