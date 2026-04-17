import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const nginxConfigPath = path.join(process.cwd(), "docker", "nginx", "default.conf");

async function readConfig() {
  return fs.promises.readFile(nginxConfigPath, "utf8");
}

test("nginx config template renders server identity and TLS files from startup placeholders", async () => {
  const config = await readConfig();

  assert.match(config, /^    server_name __NGINX_SERVER_NAME__;$/m);
  assert.match(config, /^    ssl_certificate __NGINX_SSL_CERT_FILE__;$/m);
  assert.match(config, /^    ssl_certificate_key __NGINX_SSL_KEY_FILE__;$/m);
});

test("nginx config defines general edge limits plus stricter auth limits with 429 responses", async () => {
  const config = await readConfig();

  assert.match(config, /^limit_req_zone \$binary_remote_addr zone=edge_rate_limit:10m rate=__NGINX_EDGE_RATE__;$/m);
  assert.match(config, /^limit_req_zone \$binary_remote_addr zone=auth_rate_limit:10m rate=__NGINX_AUTH_RATE__;$/m);
  assert.match(config, /^limit_conn_zone \$binary_remote_addr zone=edge_conn_limit:10m;$/m);
  assert.match(config, /^limit_req_status 429;$/m);
  assert.match(config, /^limit_conn_status 429;$/m);
  assert.match(config, /^    limit_conn edge_conn_limit __NGINX_EDGE_CONN_LIMIT__;$/m);
  assert.match(
    config,
    /location = \/login \{\s+limit_req zone=auth_rate_limit burst=__NGINX_AUTH_BURST__ nodelay;\s+proxy_pass http:\/\/app:3000;/s,
  );
  assert.match(
    config,
    /location = \/register \{\s+limit_req zone=auth_rate_limit burst=__NGINX_AUTH_BURST__ nodelay;\s+proxy_pass http:\/\/app:3000;/s,
  );
  assert.match(
    config,
    /location \/ \{\s+limit_req zone=edge_rate_limit burst=__NGINX_EDGE_BURST__ nodelay;\s+proxy_pass http:\/\/app:3000;/s,
  );
});

test("nginx config exposes a healthz location that bypasses request limiting", async () => {
  const config = await readConfig();
  const healthzBlock = config.match(/location = \/healthz \{([\s\S]*?)\n    \}/);

  assert.ok(healthzBlock, "expected an exact /healthz location block");
  assert.doesNotMatch(healthzBlock[1], /limit_req|limit_conn/);
  assert.match(healthzBlock[1], /proxy_pass http:\/\/app:3000;/);
});
