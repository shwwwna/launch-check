# The scanner: Node, Chromium and the scan server. The tag must match playwright-core in package-lock.json.
FROM mcr.microsoft.com/playwright:v1.63.0-noble AS full
# Only Chromium is used. Copying what's left into a new image drops the other browsers from the download.
RUN rm -rf /ms-playwright/firefox-* /ms-playwright/webkit-* /ms-playwright/chromium_headless_shell-* /ms-playwright/ffmpeg-*

FROM scratch
COPY --from=full / /
ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin PLAYWRIGHT_BROWSERS_PATH=/ms-playwright NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY src ./src
COPY web ./web
# Chromium's sandbox refuses to run as root.
USER pwuser
# The Worker in front keeps the limits, and is the only thing that can reach this port.
ENV HOST=0.0.0.0 PORT=8080 SCANS_PER_HOUR=0
EXPOSE 8080
CMD ["node", "web/server.js"]
