FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY src ./src
COPY shared ./shared
COPY cli ./cli
COPY scripts ./scripts
COPY docs ./docs
ARG TLDRAW_LOCAL_MODE=true
ENV TLDRAW_LOCAL_MODE=${TLDRAW_LOCAL_MODE}
RUN npm run build

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0 DATA_DIR=/app/data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force \
    && mkdir -p /app/data && chown node:node /app/data
COPY --from=build /app/dist ./dist
COPY server ./server
COPY scripts ./scripts
COPY shared ./shared
COPY cli ./cli
COPY docs ./docs
COPY --from=build /app/downloads ./downloads
USER node
EXPOSE 8787
CMD ["node", "server/index.js"]
