import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const entrypointPath = path.join(process.cwd(), "docker", "nginx", "entrypoint.sh");
const templatePath = path.join(process.cwd(), "docker", "nginx", "default.conf");

async function createHarness() {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "nginx-entrypoint-test-"));
  const sslDir = path.join(tempDir, "ssl");
  const binDir = path.join(tempDir, "bin");
  const configFile = path.join(tempDir, "default.conf");
  const certFile = path.join(sslDir, "tls.crt");
  const keyFile = path.join(sslDir, "tls.key");
  const callsFile = path.join(tempDir, "nginx.calls");
  const fakeNginxPath = path.join(binDir, "nginx");

  await fs.promises.mkdir(sslDir, { recursive: true });
  await fs.promises.mkdir(binDir, { recursive: true });
  await fs.promises.writeFile(
    fakeNginxPath,
    [
      "#!/bin/sh",
      "set -eu",
      "printf '%s\\n' \"$*\" >> \"${NGINX_CALLS_FILE}\"",
      "if [ \"${1:-}\" = \"-t\" ] && [ \"${FAKE_NGINX_TEST_FAIL:-0}\" = \"1\" ]; then",
      "  echo \"synthetic nginx -t failure\" >&2",
      "  exit 1",
      "fi",
      "exit 0",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );

  const baseEnv = {
    ...process.env,
    PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    NGINX_CALLS_FILE: callsFile,
    NGINX_CONFIG_FILE: configFile,
    NGINX_SERVER_NAME: "example.com",
    NGINX_SSL_CERT_FILE: certFile,
    NGINX_SSL_DIR: sslDir,
    NGINX_SSL_KEY_FILE: keyFile,
    NGINX_TEMPLATE_FILE: templatePath,
  };

  return { baseEnv, callsFile, certFile, configFile, keyFile, tempDir };
}

async function runEntrypoint(env) {
  return execFileAsync("sh", [entrypointPath], {
    cwd: process.cwd(),
    env,
  });
}

async function expectEntrypointFailure(env, pattern) {
  try {
    await runEntrypoint(env);
    assert.fail("expected entrypoint to fail");
  } catch (error) {
    const output = `${error.stdout ?? ""}\n${error.stderr ?? ""}\n${error.message}`;
    assert.match(output, pattern);
    return error;
  }
}

async function readCalls(callsFile) {
  const content = await fs.promises.readFile(callsFile, "utf8").catch(() => "");
  return content
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

test("nginx entrypoint defaults to auto mode, generates TLS when missing, renders the config, validates it, and starts nginx", async () => {
  const { baseEnv, callsFile, certFile, configFile, keyFile } = await createHarness();

  await runEntrypoint({
    ...baseEnv,
    NGINX_AUTH_BURST: "4",
    NGINX_AUTH_RATE: "6r/m",
    NGINX_EDGE_BURST: "50",
    NGINX_EDGE_CONN_LIMIT: "35",
    NGINX_EDGE_RATE: "25r/s",
  });

  const certPem = await fs.promises.readFile(certFile, "utf8");
  const keyPem = await fs.promises.readFile(keyFile, "utf8");
  const renderedConfig = await fs.promises.readFile(configFile, "utf8");
  const calls = await readCalls(callsFile);
  const certificate = new X509Certificate(certPem);

  assert.match(certPem, /BEGIN CERTIFICATE/);
  assert.match(keyPem, /BEGIN PRIVATE KEY/);
  assert.match(certificate.subject, /CN=example\.com/);
  assert.match(certificate.subjectAltName ?? "", /DNS:example\.com/);
  assert.match(renderedConfig, /server_name example\.com;/);
  assert.match(renderedConfig, new RegExp(`ssl_certificate ${certFile.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")};`));
  assert.match(renderedConfig, new RegExp(`ssl_certificate_key ${keyFile.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")};`));
  assert.match(renderedConfig, /rate=25r\/s;/);
  assert.match(renderedConfig, /burst=50 nodelay;/);
  assert.match(renderedConfig, /limit_conn edge_conn_limit 35;/);
  assert.match(renderedConfig, /rate=6r\/m;/);
  assert.match(renderedConfig, /burst=4 nodelay;/);
  assert.deepEqual(calls, [`-t -c ${configFile}`, `-c ${configFile} -g daemon off;`]);
});

test("nginx entrypoint auto mode reuses provided TLS files when both already exist", async () => {
  const { baseEnv, callsFile, certFile, configFile, keyFile } = await createHarness();

  await fs.promises.writeFile(certFile, "provided cert");
  await fs.promises.writeFile(keyFile, "provided key");

  await runEntrypoint(baseEnv);

  const renderedConfig = await fs.promises.readFile(configFile, "utf8");
  const calls = await readCalls(callsFile);

  assert.match(renderedConfig, /server_name example\.com;/);
  assert.match(renderedConfig, new RegExp(`ssl_certificate ${certFile.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")};`));
  assert.match(renderedConfig, new RegExp(`ssl_certificate_key ${keyFile.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")};`));
  assert.deepEqual(calls, [`-t -c ${configFile}`, `-c ${configFile} -g daemon off;`]);
});

test("nginx entrypoint rejects provided mode when the server name is empty", async () => {
  const { baseEnv, certFile, keyFile } = await createHarness();

  await fs.promises.writeFile(certFile, "provided cert");
  await fs.promises.writeFile(keyFile, "provided key");

  await expectEntrypointFailure(
    {
      ...baseEnv,
      NGINX_SERVER_NAME: "",
    },
    /NGINX_SERVER_NAME must be set/i,
  );
});

test("nginx entrypoint rejects provided mode when TLS files are unreadable or missing", async () => {
  const { baseEnv } = await createHarness();

  await expectEntrypointFailure(
    {
      ...baseEnv,
      NGINX_TLS_MODE: "provided",
    },
    /TLS certificate file must exist and be readable/i,
  );
});

test("nginx entrypoint rejects invalid TLS modes", async () => {
  const { baseEnv, certFile, keyFile } = await createHarness();

  await fs.promises.writeFile(certFile, "provided cert");
  await fs.promises.writeFile(keyFile, "provided key");

  await expectEntrypointFailure(
    {
      ...baseEnv,
      NGINX_TLS_MODE: "invalid",
    },
    /NGINX_TLS_MODE must be one of: auto, provided, self-signed/i,
  );
});

test("nginx entrypoint generates localhost SANs only for explicit self-signed localhost mode", async () => {
  const { baseEnv, callsFile, certFile, configFile, keyFile } = await createHarness();

  await runEntrypoint({
    ...baseEnv,
    NGINX_SERVER_NAME: "localhost",
    NGINX_TLS_MODE: "self-signed",
  });

  const certPem = await fs.promises.readFile(certFile, "utf8");
  const keyPem = await fs.promises.readFile(keyFile, "utf8");
  const renderedConfig = await fs.promises.readFile(configFile, "utf8");
  const calls = await readCalls(callsFile);
  const certificate = new X509Certificate(certPem);

  assert.match(certPem, /BEGIN CERTIFICATE/);
  assert.match(keyPem, /BEGIN PRIVATE KEY/);
  assert.match(certificate.subject, /CN=localhost/);
  assert.match(certificate.subjectAltName ?? "", /DNS:localhost/);
  assert.match(certificate.subjectAltName ?? "", /IP Address:127\.0\.0\.1/);
  assert.match(renderedConfig, /server_name localhost;/);
  assert.deepEqual(calls, [`-t -c ${configFile}`, `-c ${configFile} -g daemon off;`]);
});

test("nginx entrypoint fails closed in self-signed mode when only one TLS file exists", async () => {
  const { baseEnv, certFile } = await createHarness();

  await fs.promises.writeFile(certFile, "stale cert");

  await expectEntrypointFailure(
    {
      ...baseEnv,
      NGINX_SERVER_NAME: "localhost",
      NGINX_TLS_MODE: "self-signed",
    },
    /both TLS files must be absent or both must already exist/i,
  );
});

test("nginx entrypoint fails closed in auto mode when only one TLS file exists", async () => {
  const { baseEnv, certFile } = await createHarness();

  await fs.promises.writeFile(certFile, "stale cert");

  await expectEntrypointFailure(baseEnv, /both TLS files must be absent or both must already exist/i);
});

test("nginx entrypoint stops before starting nginx when nginx -t fails", async () => {
  const { baseEnv, callsFile, certFile, configFile, keyFile } = await createHarness();

  await fs.promises.writeFile(certFile, "provided cert");
  await fs.promises.writeFile(keyFile, "provided key");

  await expectEntrypointFailure(
    {
      ...baseEnv,
      FAKE_NGINX_TEST_FAIL: "1",
    },
    /synthetic nginx -t failure/i,
  );

  const calls = await readCalls(callsFile);
  assert.deepEqual(calls, [`-t -c ${configFile}`]);
});
