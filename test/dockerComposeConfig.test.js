import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const dockerComposePath = path.join(process.cwd(), "docker-compose.yml");

async function readCompose() {
  return fs.promises.readFile(dockerComposePath, "utf8");
}

test("docker compose publishes nginx through env-driven host ports instead of hardcoded 80/443", async () => {
  const compose = await readCompose();

  assert.match(compose, /- "\$\{NGINX_HTTP_PORT:-80\}:80"/);
  assert.match(compose, /- "\$\{NGINX_HTTPS_PORT:-443\}:443"/);
  assert.doesNotMatch(compose, /- "80:80"/);
  assert.doesNotMatch(compose, /- "443:443"/);
});

test("docker compose defaults nginx TLS mode to auto and does not hardcode a localhost-only certificate subject", async () => {
  const compose = await readCompose();

  assert.match(compose, /NGINX_TLS_MODE: \$\{NGINX_TLS_MODE:-auto\}/);
  assert.doesNotMatch(compose, /SSL_SUBJECT:/);
  assert.doesNotMatch(compose, /SSL_SUBJECT_ALT_NAMES:/);
});
