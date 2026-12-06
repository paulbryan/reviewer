FROM node:26-bookworm-slim

# git: the app clones repos and reads diffs. ca-certificates: HTTPS to GitHub and Anthropic.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
# Dev dependencies stay: tsx runs the server and vite builds the UI.
RUN npm ci
COPY . .
RUN npm run build:ui

# The server has no authentication: publish the port only behind something that provides it.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 REVIEW_HOME=/data
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
CMD ["node_modules/.bin/tsx", "src/index.ts"]
