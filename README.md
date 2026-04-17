# Lost & Found

Lost & Found is a full-stack web app for posting and managing lost-and-found notices. The app uses Node.js, Express, EJS, Passport, MongoDB, and Mongoose, and is set up to run behind nginx with fail-closed TLS through Docker Compose.

Users can:

- register and log in
- post lost or found notices with optional images
- browse and search notices
- reply to notices
- manage profile details and profile image

## Tech Stack

- Backend: Node.js, Express
- Database: MongoDB + Mongoose
- Data access layer: Mongoose models + repository layer
- Views: EJS
- Auth: Passport Local + `express-session`
- File upload: Multer
- Frontend: Bootstrap 5, jQuery, custom CSS
- Container stack: Docker, Docker Compose, nginx, env-driven TLS bootstrap

## Project Structure

```text
./
├─ app.js
├─ config/
│  ├─ db.js
│  ├─ passport.js
│  └─ session.js
├─ controllers/
│  ├─ authController.js
│  ├─ noticeController.js
│  └─ profileController.js
├─ docker/
│  └─ nginx/
│     ├─ default.conf
│     ├─ Dockerfile
│     ├─ entrypoint.sh
│     └─ ssl/
├─ middleware/
│  ├─ authMiddleware.js
│  ├─ csrf.js
│  └─ rateLimiters.js
├─ models/
│  ├─ Notice.js
│  └─ User.js
├─ public/
│  ├─ css/styles.css
│  ├─ js/
│  │  ├─ main.js
│  │  └─ profile.js
│  └─ uploads/
├─ repositories/
│  ├─ noticeRepository.js
│  └─ userRepository.js
├─ routes/
│  ├─ authRoutes.js
│  ├─ noticeRoutes.js
│  └─ profileRoutes.js
├─ test/
├─ utils/
│  ├─ authMessages.js
│  ├─ html.js
│  ├─ imageUpload.js
│  └─ passwordPolicy.js
├─ views/
│  ├─ index.ejs
│  ├─ layout.ejs
│  ├─ login.ejs
│  ├─ notice_form.ejs
│  ├─ notices.ejs
│  ├─ profile.ejs
│  ├─ register.ejs
│  └─ partials/
│     ├─ home.ejs
│     ├─ login.ejs
│     ├─ notice_form.ejs
│     ├─ notices.ejs
│     ├─ profile.ejs
│     └─ register.ejs
├─ .dockerignore
├─ .env.example
├─ docker-compose.yml
├─ Dockerfile
├─ server.js
└─ setup.sh
```

## Environment Variables

Copy `.env.example` to `.env` and adjust values as needed.

```env
NODE_ENV=production
PORT=3000
MONGO_URI=mongodb://mongo:27017/lost-and-found
REDIS_URL=redis://localhost:6379
SESSION_COOKIE_NAME=lost-found.sid
SESSION_COOKIE_MAX_AGE_MS=86400000
SESSION_COOKIE_SAME_SITE=lax
SESSION_COOKIE_SECURE=auto
SESSION_STORE=memory
SESSION_SECRET=change-me # placeholder only; direct runtime deployment must replace this

# Host bootstrap settings for setup.sh
SETUP_ENABLE_SSH=true
SETUP_SSH_PORT=10100 # placeholder only; setup.sh should refuse to continue until this changes
SETUP_SSH_KEY_ONLY=true
SETUP_SSH_TARGET_USER= # required when SSH bootstrap is enabled
SETUP_SSH_PERMIT_ROOT_LOGIN=no
SETUP_CONFIRM=

# Nginx runtime settings
NGINX_TLS_MODE=provided
NGINX_SERVER_NAME=
NGINX_SSL_DIR=./docker/nginx/ssl # host path mounted into /etc/nginx/ssl in the nginx container
NGINX_EDGE_RATE=20r/s
NGINX_EDGE_BURST=40
NGINX_EDGE_CONN_LIMIT=30
NGINX_AUTH_RATE=10r/m
NGINX_AUTH_BURST=10
```

Notes:

- Default mode is `production` unless you explicitly override `NODE_ENV`.
- For Docker Compose, the default Mongo connection string already points to the `mongo` service.
- For Docker Compose, `REDIS_URL` and `SESSION_STORE=redis` are set automatically.
- For Docker Compose production mode, session cookies are forced `Secure` and stay proxy-aware behind nginx.
- For local development without Redis, keep `SESSION_STORE=memory`.
- For local non-Docker development, set `MONGO_URI` to your local or hosted MongoDB instance.
- `setup.sh` reads `SETUP_*` values from `.env` during preflight, so host bootstrap behavior can be changed without editing the script.
- `setup.sh` replaces a weak or placeholder `SESSION_SECRET` with a generated strong secret before deployment.
- `SETUP_SSH_TARGET_USER` must be set explicitly before SSH bootstrap is allowed to run.
- `SETUP_SSH_PORT=10100` is a template placeholder only. `setup.sh` should require you to change it before mutating SSH.
- Direct runtime deployment should use `NGINX_TLS_MODE=provided`; `self-signed` is only for explicit localhost or staging smoke tests.

## Quick Setup

### Option 1: Host bootstrap script

Use [setup.sh](./setup.sh) on Debian or Ubuntu to install Docker, common system packages, UFW rules, and OpenSSH server hardening for the container stack.

```bash
sudo bash setup.sh
```

What it does:

- installs Docker Engine, Buildx, and Compose plugin
- installs common packages such as `curl`, `git`, `openssl`, `jq`, and `ufw`
- on the first run, creates `.env` from `.env.example` and exits before mutating the host
- defaults `NODE_ENV` to `production` in `.env` if it is missing
- reads `SETUP_*` values from `.env` during preflight, prints the resolved mutation plan, and requires explicit confirmation before mutation
- replaces a weak or placeholder `SESSION_SECRET` with a generated 64-hex-character secret
- installs `openssh-server` if it is missing
- validates that the SSH target user already has a non-empty `authorized_keys` file before enabling key-only auth
- writes an `sshd_config.d` drop-in that enforces key-based auth only and uses the configured SSH port
- enables Docker on boot
- allows the configured SSH port, `80/tcp`, and `443/tcp` in UFW
- adds UFW route rules so forwarded traffic can actually reach the docker-published nginx ports
- keeps the currently active SSH port open during migration instead of removing it automatically

Caution:

- With `SETUP_SSH_KEY_ONLY=true`, the script fails loudly if the target user does not already have a working `~/.ssh/authorized_keys`.
- `SETUP_CONFIRM=yes` is the non-interactive override for automation. Interactive runs should prompt for an explicit `yes`.

Recommended host bootstrap flow:

1. Run `sudo bash setup.sh` once to generate `.env` if it does not exist, then stop.
2. Edit `.env` and set:
   - `SETUP_SSH_TARGET_USER` to the real admin account
   - `SETUP_SSH_PORT` to the non-placeholder port you want to keep
   - `SESSION_SECRET` if you do not want setup to generate one automatically
3. Make sure the target user can already log in with SSH keys.
4. Run `sudo bash setup.sh` again and confirm the preflight summary.
5. Verify SSH access on the new port before you close the current session.
6. Remove the old SSH firewall rule manually only after the new port is confirmed working.

### Option 2: Local Node.js development

```bash
npm install
cp .env.example .env
sed -i.bak 's/^NODE_ENV=.*/NODE_ENV=development/' .env
npm run dev
```

Open:

```text
http://localhost:3000
```

### Option 3: Direct runtime deployment

Use this path when you are deploying with `docker compose up` directly and not relying on `setup.sh` for runtime safety.

Required before start:

```env
NODE_ENV=production
SESSION_SECRET=<strong secret, 32+ chars>
NGINX_TLS_MODE=provided
NGINX_SERVER_NAME=example.com
NGINX_SSL_DIR=/absolute/path/to/cert-directory
```

Rules:

- `SESSION_SECRET=change-me` is not deployable.
- `docker compose` should fail fast if `SESSION_SECRET` is missing.
- `docker compose` should fail fast if `NGINX_SERVER_NAME` is missing.
- `NGINX_TLS_MODE=provided` requires readable cert and key files mounted from `NGINX_SSL_DIR`.
- `setup.sh` is convenience bootstrap only; direct runtime checks must still reject weak secrets and invalid TLS config.

## Docker Compose

Build and start the full stack:

```bash
docker compose up --build
```

Services:

- `app`: Express application on port `3000` inside the network
- `mongo`: MongoDB database with persistent volume
- `redis`: session store for Docker/prod
- `nginx`: reverse proxy that exposes ports `80` and `443`

Open the configured HTTPS host after nginx has passed its TLS checks. The default `provided` mode is intended for real cert/key material, not localhost placeholders.

### Local Compose smoke test

Use the self-signed path only when you intentionally want localhost TLS for a local smoke test.

```bash
./compose-local.sh up --build -d
```

Notes:

- `compose-local.sh` auto-creates and repairs a gitignored `.env.compose-local` file so both `up` and `down` work without ad hoc env prefixes
- the wrapper always pins `NGINX_TLS_MODE=self-signed` and `NGINX_SERVER_NAME=localhost` for this smoke path
- if `.env.compose-local` has a weak or missing `SESSION_SECRET`, the wrapper replaces it with a generated strong secret before calling Docker Compose
- stop the smoke stack with `./compose-local.sh down`
- nginx redirects HTTP to HTTPS
- with `NGINX_TLS_MODE=self-signed`, nginx generates a localhost certificate automatically if the TLS files do not exist
- the generated certificate includes `subjectAltName` entries for `localhost` and `127.0.0.1`
- if you already generated an older local cert, delete the old TLS files once and restart the stack to regenerate them
- nginx applies edge rate limiting before proxying requests to the app and returns `429` when the burst budget is exhausted
- `/login` and `/register` should use a stricter auth-specific rate limit than general browsing traffic
- `/healthz` should bypass request limiting so healthchecks do not consume rate-limit budget
- uploaded files are stored in a Docker volume mounted at `/app/public/uploads`
- the `app` container runs as the non-root `node` user
- the `app` container uses a read-only root filesystem, drops Linux capabilities, and only writes to the uploads volume and `/tmp`
- nginx waits for the app healthcheck before starting and forwards a request ID header into the app
- the app exposes `/healthz` for container health checks without invoking the full session/view stack
- expected fail-fast errors include: weak session secret, invalid production cookie settings, missing provided TLS files, invalid TLS mode, and failed `nginx -t`

## Application Notes

### Authentication

- Register with `login_id`, `nickname`, `email`, `password`, and optional profile image
- Log in through Passport local strategy using `login_id` and `password`
- Logout is `POST /logout` and requires a CSRF token
- Session cookies are proxy-aware for the nginx setup
- Session cookies default to `HttpOnly`, `SameSite=Lax`, and 24-hour max age
- Production Docker runs force `Secure` cookies; local development can keep `SESSION_COOKIE_SECURE=auto`
- Forms include CSRF tokens and protected write routes reject missing or invalid tokens

### Notices

- Create lost or found notices with `type`, `date`, `venue`, `contact`, `description`, and optional image
- View all notices or only the current user's notices
- Reply to notices
- Delete only notices owned by the current user
- Request and response text are HTML-escaped before rendering

### Profile

- Update nickname and email with current-password confirmation
- Update password with validation checks
- Update profile image with server-side content validation

## Upload Handling

- Max image size: `2MB`
- Accepted image formats are validated from file bytes, not just MIME type
- Uploaded files are stored under `public/uploads/`

## Data Layer

The project uses MongoDB with Mongoose and a thin repository layer.

Main files:

- [config/db.js](./config/db.js)
- [models/User.js](./models/User.js)
- [models/Notice.js](./models/Notice.js)
- [repositories/userRepository.js](./repositories/userRepository.js)
- [repositories/noticeRepository.js](./repositories/noticeRepository.js)

## Frontend Notes

- Bootstrap is loaded from CDN
- jQuery is installed through npm and served locally from `/vendor/jquery/jquery.min.js`
- Main client-side behavior lives in `public/js/main.js` and `public/js/profile.js`

## Tests

Run the current test suite with:

```bash
npm test
```

## Security and Repo Hygiene

- `.env` is ignored; use `.env.example` as the template
- `node_modules/` is ignored and should not be committed
- local SSL files under `docker/nginx/ssl/` are ignored except for `.gitkeep`
- runtime uploads under `public/uploads/` are ignored except for `.gitkeep`
- login, registration, notice writes, replies, profile updates, and logout are CSRF-protected
- login attempts are rate-limited
- Docker Compose uses Redis-backed sessions; direct local runs can fall back to memory sessions
- nginx forwards `X-Request-Id` to the app so edge and app logs can be correlated
- the production image only copies runtime application files; tests, docs, and local setup files are excluded from the container build context
