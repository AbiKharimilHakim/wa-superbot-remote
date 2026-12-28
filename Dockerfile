FROM node:22-alpine

# Chromium headless + FFmpeg + LibreOffice headless (termasuk libreoffice-draw untuk PDF import)
RUN apk add --no-cache \
  chromium \
  ffmpeg \
  libreoffice-writer \
  libreoffice-calc \
  libreoffice-impress \
  libreoffice-draw \
  libreoffice-common \
  nss \
  freetype \
  harfbuzz \
  ca-certificates \
  ttf-freefont \
  ttf-dejavu \
  ttf-liberation

WORKDIR /app

ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY scripts ./scripts

RUN mkdir -p /data/auth_info /data/state

ENV NODE_ENV=production
ENV AUTH_DIR=/data/auth_info
ENV DATA_DIR=/data/state
ENV PORT=8080
ENV TIMEZONE=Asia/Jakarta

EXPOSE 8080

CMD ["node", "src/index.js"]
