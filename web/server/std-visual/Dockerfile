FROM node:24-bookworm-slim
WORKDIR /srv/renderer
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
RUN ./node_modules/.bin/playwright install --with-deps chromium \
    && apt-get update && apt-get install -y --no-install-recommends fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*
COPY server/std-visual/*.mjs ./
# Dependencies and browsers are provided by the pinned Web lockfile.
RUN chmod -R a+rX /opt/playwright
USER node
ENV WQN_STD_VISUAL_RENDER_HOST=0.0.0.0
EXPOSE 7314
CMD ["node", "index.mjs"]
