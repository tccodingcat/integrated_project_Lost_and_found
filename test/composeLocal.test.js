import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const composeLocalScriptPath = path.join(process.cwd(), "compose-local.sh");
const STRONG_SECRET = "0123456789abcdef0123456789ABCDEF0123456789abcdef0123456789ABCDEF";

async function createHarness() {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "compose-local-test-"));
  const binDir = path.join(tempDir, "bin");
  const dockerCallsFile = path.join(tempDir, "docker.calls");
  const envFile = path.join(tempDir, "compose-local.env");
  const fakeDockerPath = path.join(binDir, "docker");
  const fakeOpensslPath = path.join(binDir, "openssl");

  await fs.promises.mkdir(binDir, { recursive: true });
  await fs.promises.writeFile(
    fakeDockerPath,
    [
      "#!/bin/sh",
      "set -eu",
      "printf '%s\\n' \"$*\" >>\"${DOCKER_CALLS_FILE}\"",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  await fs.promises.writeFile(
    fakeOpensslPath,
    [
      "#!/bin/sh",
      "set -eu",
      "if [ \"$1\" = \"rand\" ] && [ \"$2\" = \"-hex\" ] && [ \"$3\" = \"32\" ]; then",
      `  printf '%s\\n' '${STRONG_SECRET}'`,
      "  exit 0",
      "fi",
      "echo \"unexpected openssl invocation: $*\" >&2",
      "exit 1",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );

  return { binDir, dockerCallsFile, envFile };
}

function runComposeLocal(commandArgs, { binDir, dockerCallsFile, envFile }) {
  return spawnSync("bash", [composeLocalScriptPath, ...commandArgs], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
      COMPOSE_LOCAL_ENV_FILE: envFile,
      DOCKER_CALLS_FILE: dockerCallsFile,
    },
  });
}

async function readDockerCalls(callsFile) {
  const content = await fs.promises.readFile(callsFile, "utf8");
  return content
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

test("compose-local up creates a local env file with safe localhost defaults and uses it for docker compose", async () => {
  const harness = await createHarness();

  const result = runComposeLocal(["up", "--build", "-d"], harness);

  assert.equal(result.status, 0, result.stderr);

  const envContent = await fs.promises.readFile(harness.envFile, "utf8");
  const dockerCalls = await readDockerCalls(harness.dockerCallsFile);

  assert.match(envContent, new RegExp(`^SESSION_SECRET=${STRONG_SECRET}$`, "m"));
  assert.match(envContent, /^NGINX_TLS_MODE=self-signed$/m);
  assert.match(envContent, /^NGINX_SERVER_NAME=localhost$/m);
  assert.match(envContent, /^NGINX_SSL_DIR=\.\/docker\/nginx\/ssl$/m);
  assert.deepEqual(dockerCalls, [`compose --env-file ${harness.envFile} up --build -d`]);
});

test("compose-local down repairs a weak env file before invoking docker compose", async () => {
  const harness = await createHarness();

  await fs.promises.writeFile(
    harness.envFile,
    ["SESSION_SECRET=change-me", "NGINX_TLS_MODE=provided", "NGINX_SERVER_NAME=", "NGINX_SSL_DIR=./bad"].join("\n"),
  );

  const result = runComposeLocal(["down"], harness);

  assert.equal(result.status, 0, result.stderr);

  const envContent = await fs.promises.readFile(harness.envFile, "utf8");
  const dockerCalls = await readDockerCalls(harness.dockerCallsFile);

  assert.match(envContent, new RegExp(`^SESSION_SECRET=${STRONG_SECRET}$`, "m"));
  assert.match(envContent, /^NGINX_TLS_MODE=self-signed$/m);
  assert.match(envContent, /^NGINX_SERVER_NAME=localhost$/m);
  assert.match(envContent, /^NGINX_SSL_DIR=\.\/docker\/nginx\/ssl$/m);
  assert.deepEqual(dockerCalls, [`compose --env-file ${harness.envFile} down`]);
});
