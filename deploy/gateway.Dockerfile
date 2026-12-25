FROM node:24.12.0-bookworm-slim AS pages
RUN npm install --global pnpm@11.9.0
WORKDIR /app
COPY client/package.json client/pnpm-lock.yaml client/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY client/ ./
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL
RUN test -n "$VITE_API_URL" && pnpm build

FROM nginx:1.30-alpine
COPY deploy/gateway/nginx.conf /etc/nginx/nginx.conf
COPY deploy/gateway/to-server.conf deploy/gateway/page-headers.conf /etc/nginx/
COPY --chmod=755 deploy/gateway/copies.sh /usr/local/bin/copies
COPY --chmod=755 deploy/gateway/start.sh /usr/local/bin/start-gateway
COPY --chmod=755 deploy/gateway/maintenance.sh /usr/local/bin/maintenance
COPY deploy/gateway/maintenance.html /usr/share/nginx/maintenance/
RUN install -d -o nginx -g nginx /var/lib/gateway
COPY --from=pages /app/dist /usr/share/nginx/html
USER nginx
EXPOSE 8443
ENTRYPOINT ["start-gateway"]
