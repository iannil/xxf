FROM node:22-alpine AS base
WORKDIR /app

COPY package.json ./
COPY dist/sdk/xxf-server.es.js ./dist/sdk/xxf-server.es.js
COPY sidecar/server.mjs ./sidecar/server.mjs

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8787

EXPOSE 8787
USER node
CMD ["node", "sidecar/server.mjs"]
