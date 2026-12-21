FROM node:24-bookworm-slim AS source
WORKDIR /app
COPY package*.json tsconfig.json ./
COPY apps apps
COPY packages packages
RUN npm ci
COPY scripts scripts
COPY infra/postgres infra/postgres
COPY tests tests
FROM source AS build
RUN npm run build
FROM caddy:2-alpine
COPY infra/docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web-public/dist /srv/public
COPY --from=build /app/apps/web-personal/dist /srv/personal
COPY --from=build /app/apps/web-business/dist /srv/business
COPY --from=build /app/apps/web-staff/dist /srv/staff
