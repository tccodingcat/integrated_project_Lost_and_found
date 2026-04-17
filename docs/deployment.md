# Deployment

[Back to README](../README.md)

## Direct Runtime Deployment

Use `docker compose up --build` when you already have real TLS material.

Required env:

- `NODE_ENV=production`
- `SESSION_SECRET`
- `NGINX_TLS_MODE=provided`
- `NGINX_SERVER_NAME`
- `NGINX_SSL_DIR`

Rules:

- Missing `SESSION_SECRET` fails fast.
- Missing `NGINX_SERVER_NAME` fails fast.
- Missing TLS cert/key files fail fast.
- nginx starts only after `nginx -t` passes.

## Local Smoke Test

Use the wrapper for localhost-only self-signed testing:

```bash
./compose-local.sh up --build -d
./compose-local.sh down
```

What it does:

- auto-creates or repairs `.env.compose-local`
- pins `NGINX_TLS_MODE=self-signed`
- pins `NGINX_SERVER_NAME=localhost`
- generates a strong local `SESSION_SECRET` if needed

## Runtime Checks

- nginx serves `/healthz`
- `/healthz` bypasses request limiting
- `/login` and `/register` use stricter rate limits than general browsing
- the app is exposed through the app index route at `/`
