# Lost & Found

Lost & Found is a full-stack web app for posting and managing lost-and-found notices. The app uses Node.js, Express, EJS, Passport, MongoDB, and Mongoose, and is now set up to run behind nginx with local SSL through Docker Compose.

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
- Container stack: Docker, Docker Compose, nginx, local self-signed SSL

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
PORT=3000
MONGO_URI=mongodb://mongo:27017/lost-and-found
REDIS_URL=redis://localhost:6379
SESSION_COOKIE_NAME=lost-found.sid
SESSION_COOKIE_MAX_AGE_MS=86400000
SESSION_COOKIE_SAME_SITE=lax
SESSION_COOKIE_SECURE=auto
SESSION_STORE=memory
SESSION_SECRET=change-me
```

Notes:

- For Docker Compose, the default Mongo connection string already points to the `mongo` service.
- For Docker Compose, `REDIS_URL` and `SESSION_STORE=redis` are set automatically.
- For Docker Compose production mode, session cookies are forced `Secure` and stay proxy-aware behind nginx.
- For local development without Redis, keep `SESSION_STORE=memory`.
- For local non-Docker development, set `MONGO_URI` to your local or hosted MongoDB instance.

## Quick Setup

### Option 1: Host bootstrap script

Use [setup.sh](./setup.sh) on Debian or Ubuntu to install Docker, common system packages, and UFW rules for the container stack.

```bash
sudo bash setup.sh
```

What it does:

- installs Docker Engine, Buildx, and Compose plugin
- installs common packages such as `curl`, `git`, `openssl`, `jq`, and `ufw`
- enables Docker on boot
- allows `OpenSSH`, `80/tcp`, and `443/tcp` in UFW
- creates `.env` from `.env.example` if missing

Caution:

- `setup.sh` resets UFW before applying the project rules. Review it before running on a machine with existing firewall policy.

### Option 2: Local Node.js development

```bash
npm install
cp .env.example .env
npm run dev
```

Open:

```text
http://localhost:3000
```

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

Open:

```text
https://localhost
```

Notes:

- nginx redirects HTTP to HTTPS
- nginx generates a self-signed certificate automatically if `docker/nginx/ssl/dev.crt` and `docker/nginx/ssl/dev.key` do not exist
- uploaded files are stored in a Docker volume mounted at `/app/public/uploads`
- the `app` container runs as the non-root `node` user
- the `app` container uses a read-only root filesystem, drops Linux capabilities, and only writes to the uploads volume and `/tmp`
- nginx waits for the app healthcheck before starting and forwards a request ID header into the app
- the app exposes `/healthz` for container health checks without invoking the full session/view stack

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
