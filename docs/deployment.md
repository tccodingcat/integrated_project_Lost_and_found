# Deployment

[Back to README](../README.md)

## Direct Runtime Deployment

Use this flow when the VPS already exists and SSH and firewall are already managed. nginx will auto-use mounted TLS files when they exist and otherwise mint a self-signed certificate at container startup.

1. Prepare or repair the runtime env:

```bash
bash setup.sh existing-vps
```

What it does:

- creates `.env` from `.env.example` when needed
- defaults `NODE_ENV=production` when missing
- replaces a weak `SESSION_SECRET` with a generated strong value
- forces `SETUP_ENABLE_SSH=false` so the env stays in runtime mode instead of bootstrap mode
- changes the published nginx host ports away from `80` and `443` to `8080` and `8443` when they are missing or still on the defaults

2. Review `.env` and set your real runtime values:

- `MONGO_URI`
- `REDIS_URL`
- `NGINX_SERVER_NAME`
- `NGINX_HTTP_PORT`
- `NGINX_HTTPS_PORT`
- `NGINX_SSL_DIR`
- `NGINX_TLS_MODE=auto`

Frontend asset notes:

- Bootstrap CSS and JS are served locally from `/vendor/bootstrap` through Express.
- The app does not require public Bootstrap CDN or Google Fonts access to render the core UI.
- This avoids page stalls on restricted, filtered, or unstable mobile networks.

3. Start the stack:

```bash
docker compose up --build -d
```

Required env:

- `NODE_ENV=production`
- `SESSION_SECRET`
- `NGINX_TLS_MODE=auto` or `NGINX_TLS_MODE=provided`
- `NGINX_SERVER_NAME`
- `NGINX_SSL_DIR`

Rules:

- Missing `SESSION_SECRET` fails fast.
- Missing `NGINX_SERVER_NAME` fails fast.
- `NGINX_TLS_MODE=provided` fails fast when the mounted TLS cert/key files are missing.
- `NGINX_TLS_MODE=auto` generates a self-signed cert when both TLS files are absent.
- Any mode fails fast when only one TLS file exists.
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
- keeps core frontend assets local so smoke tests do not depend on third-party CDNs

## Runtime Checks

- nginx serves `/healthz`
- `/healthz` bypasses request limiting
- `/login` and `/register` use stricter rate limits than general browsing
- the app is exposed through the app index route at `/`
