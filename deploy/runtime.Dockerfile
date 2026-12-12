# Build from a locally verified frontend; no frontend compilation on the 2 GB host.
ARG BASE_IMAGE=node:24-bookworm-slim
FROM ${BASE_IMAGE}
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0 DATA_DIR=/app/data
WORKDIR /app
COPY package.json package-lock.json ./
ARG NPM_REGISTRY=https://registry.npmjs.org
RUN npm ci --omit=dev --ignore-scripts --registry=${NPM_REGISTRY} --no-audit --no-fund \
    && npm cache clean --force \
    && mkdir -p /app/data && chown node:node /app/data
RUN node --input-type=module -e "import sharp from 'sharp'; await sharp({create:{width:1,height:1,channels:3,background:'#ffffff'}}).webp().toBuffer()"
COPY dist ./dist
COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
COPY cli ./cli
COPY docs ./docs
COPY downloads ./downloads
COPY deploy ./deploy
USER node
EXPOSE 8787
CMD ["node", "server/index.js"]
