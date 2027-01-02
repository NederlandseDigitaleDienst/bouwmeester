FROM node:26-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# Copy docs for the in-app documentation page (CI places docs/ in the context)
COPY doc[s] /docs/

# VITE_* vars are baked into the bundle at build time. CI injects them; for
# local builds they default to empty and the version panel shows a placeholder.
ARG GIT_SHA=""
ARG BUILD_TIME=""
ENV VITE_GIT_SHA=$GIT_SHA
ENV VITE_BUILD_TIME=$BUILD_TIME
RUN npm run build
# The rollout asks for this to see which version is live (docker.yml).
RUN echo "$GIT_SHA" > dist/version.txt
# nginx sends these as they are (gzip_static).
RUN find dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.svg' -o -name '*.html' -o -name '*.webmanifest' \) \
    ! -name config.js -size +1k -exec gzip -9 -k {} +


FROM node:26-slim AS dev

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

EXPOSE 5173

CMD ["npm", "run", "dev", "--", "--host"]


FROM nginxinc/nginx-unprivileged:alpine AS production

COPY --from=builder /app/dist /usr/share/nginx/html

# Headers on every answer. nginx drops the ones of a level above as soon as a
# location has an add_header of its own, so every location includes this file.
# The API and the files it serves are on another address, hence https:.
COPY <<'HEADERS' /etc/nginx/security-headers.conf
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' blob: https:; connect-src 'self' https:; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'" always;
HEADERS

# Replace main nginx.conf to avoid port 80 and user directive issues
COPY <<'NGINX' /etc/nginx/nginx.conf
worker_processes auto;
error_log /var/log/nginx/error.log notice;
pid /tmp/nginx.pid;

events {
    worker_connections 1024;
}

http {
    client_body_temp_path /tmp/client_temp;
    proxy_temp_path /tmp/proxy_temp;
    fastcgi_temp_path /tmp/fastcgi_temp;
    uwsgi_temp_path /tmp/uwsgi_temp;
    scgi_temp_path /tmp/scgi_temp;

    include /etc/nginx/mime.types;
    default_type application/octet-stream;
    sendfile on;
    keepalive_timeout 65;

    # The .gz files of the build; gzip itself for what has none.
    gzip_static on;
    gzip on;
    gzip_vary on;
    gzip_proxied any;
    gzip_min_length 1024;
    gzip_types text/css application/javascript text/javascript application/json image/svg+xml application/manifest+json;

    server {
        listen 8080;
        server_name _;

        root /usr/share/nginx/html;
        index index.html;

        # Prevent nginx from including the internal port in redirects
        # (we run behind a reverse proxy on a different port)
        absolute_redirect off;

        # Service worker — never cache
        location = /sw.js {
            include /etc/nginx/security-headers.conf;
            add_header Cache-Control "no-cache, no-store, must-revalidate";
            try_files $uri =404;
        }

        # PWA manifest — light caching
        location = /manifest.webmanifest {
            include /etc/nginx/security-headers.conf;
            add_header Cache-Control "no-cache";
            try_files $uri =404;
        }

        # Hashed assets — immutable, cache forever
        location /assets/ {
            expires 1y;
            include /etc/nginx/security-headers.conf;
            add_header Cache-Control "public, immutable";
        }

        # Frontend SPA fallback — never cache index.html so deploys take effect
        location / {
            try_files $uri /index.html;
            include /etc/nginx/security-headers.conf;
            add_header Cache-Control "no-cache";
        }
    }
}
NGINX

EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
