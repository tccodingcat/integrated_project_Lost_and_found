import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const setupScriptPath = path.join(process.cwd(), "setup.sh");

const runSetupSnippet = (snippet, { env = {}, input } = {}) => {
  const result = spawnSync(
    "bash",
    [
      "-lc",
      `
        set -Eeuo pipefail
        source "${setupScriptPath}"
        ${snippet}
      `,
    ],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        ...env,
      },
      input,
    },
  );

  return {
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
    status: result.status ?? 0,
    signal: result.signal,
  };
};

const assertSuccess = (result) => {
  assert.equal(
    result.status,
    0,
    `expected success, got ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
};

test("setup bootstrap loads SETUP_* values from .env without overriding exported environment", async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "setup-bootstrap-env-"));
  const envFile = path.join(tempDir, ".env");

  await fs.promises.writeFile(
    envFile,
    [
      "PORT=3000",
      "SETUP_ENABLE_SSH=true",
      "SETUP_SSH_PORT=2222",
      "SETUP_SSH_TARGET_USER=deploy",
      "SETUP_SSH_KEY_ONLY=true",
    ].join("\n"),
  );

  const result = runSetupSnippet(
    `
      ENV_FILE="${envFile}"
      unset SETUP_ENABLE_SSH SETUP_SSH_TARGET_USER SETUP_SSH_KEY_ONLY
      load_setup_env_file
      printf '%s' "$SETUP_ENABLE_SSH|$SETUP_SSH_PORT|$SETUP_SSH_TARGET_USER|$SETUP_SSH_KEY_ONLY"
    `,
    {
      env: {
        SETUP_SSH_PORT: "2022",
      },
    },
  );

  assertSuccess(result);
  assert.equal(result.stdout, "true|2022|deploy|true");
});

test("setup bootstrap defaults the SSH target user from SUDO_USER", () => {
  const result = runSetupSnippet(`
    unset SETUP_SSH_PORT SETUP_ENABLE_SSH SETUP_SSH_TARGET_USER SETUP_SSH_KEY_ONLY SETUP_SSH_PERMIT_ROOT_LOGIN
    SUDO_USER=deploy
    apply_setup_defaults
    printf '%s' "$SETUP_SSH_PORT|\${SETUP_SSH_TARGET_USER:-}"
  `);

  assertSuccess(result);
  assert.equal(result.stdout, "10100|deploy");
});

test("setup bootstrap writes an sshd hardening drop-in for key-only auth", async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "setup-bootstrap-sshd-"));
  const configFile = path.join(tempDir, "10-integrated-project.conf");

  const result = runSetupSnippet(`
    SSHD_HARDENING_CONFIG="${configFile}"
    SETUP_SSH_PORT=2222
    SETUP_SSH_KEY_ONLY=true
    SETUP_SSH_PERMIT_ROOT_LOGIN=no
    write_sshd_hardening_config
  `);

  assertSuccess(result);

  const config = await fs.promises.readFile(configFile, "utf8");

  assert.match(config, /^Port 2222$/m);
  assert.match(config, /^PubkeyAuthentication yes$/m);
  assert.match(config, /^PasswordAuthentication no$/m);
  assert.match(config, /^KbdInteractiveAuthentication no$/m);
  assert.match(config, /^AuthenticationMethods publickey$/m);
  assert.match(config, /^PermitRootLogin no$/m);
});

test("setup bootstrap rotates a weak SESSION_SECRET during preflight", async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "setup-bootstrap-preflight-secret-"));
  const envFile = path.join(tempDir, ".env");

  await fs.promises.writeFile(
    envFile,
    ["PORT=3000", "SESSION_SECRET=change-me", "SETUP_ENABLE_SSH=false"].join("\n"),
  );

  const result = runSetupSnippet(`
    ENV_FILE="${envFile}"
    SETUP_ENABLE_SSH=false
    preflight_setup
    read_session_secret_from_env_file
  `);

  assertSuccess(result);
  assert.equal(result.stdout === "change-me", false);
  assert.match(result.stdout, /^[a-f0-9]{64}$/);

  const envContent = await fs.promises.readFile(envFile, "utf8");
  assert.match(envContent, /^SESSION_SECRET=[a-f0-9]{64}$/m);
});

test("setup bootstrap creates .env from .env.example and exits before host mutation", async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "setup-bootstrap-missing-env-"));
  const envFile = path.join(tempDir, ".env");
  const envExample = path.join(tempDir, ".env.example");
  const mutationLog = path.join(tempDir, "mutations.log");

  await fs.promises.writeFile(
    envExample,
    [
      "NODE_ENV=production",
      "SESSION_SECRET=change-me",
      "SETUP_ENABLE_SSH=true",
      "SETUP_CONFIRM=yes",
    ].join("\n"),
  );

  const result = runSetupSnippet(`
    ENV_FILE="${envFile}"
    ENV_EXAMPLE="${envExample}"
    SUDO_USER=deploy
    require_root() { :; }
    detect_os() { OS_ID=ubuntu; OS_VERSION_CODENAME=jammy; }
    install_base_packages() { printf 'install_base_packages\\n' >>"${mutationLog}"; }
    ensure_ssh_server_installed() { printf 'ensure_ssh_server_installed\\n' >>"${mutationLog}"; }
    install_docker() { printf 'install_docker\\n' >>"${mutationLog}"; }
    configure_ssh() { printf 'configure_ssh\\n' >>"${mutationLog}"; }
    configure_ufw() { printf 'configure_ufw\\n' >>"${mutationLog}"; }
    show_next_steps() { printf 'show_next_steps\\n' >>"${mutationLog}"; }
    set +e
    main
    status=$?
    set -e
    printf '%s' "$status"
  `);

  assert.equal(result.stdout, "1");
  assert.match(result.stderr, /review .*\.env/i);

  const envContent = await fs.promises.readFile(envFile, "utf8");
  assert.match(envContent, /^NODE_ENV=production$/m);
  assert.match(envContent, /^SETUP_SSH_TARGET_USER=deploy$/m);

  const mutationContent = fs.existsSync(mutationLog)
    ? await fs.promises.readFile(mutationLog, "utf8")
    : "";
  assert.equal(mutationContent, "");
});

test("setup bootstrap refuses non-interactive runs without SETUP_CONFIRM=yes", async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "setup-bootstrap-confirm-"));
  const envFile = path.join(tempDir, ".env");
  const mutationLog = path.join(tempDir, "mutations.log");

  await fs.promises.writeFile(
    envFile,
    [
      "NODE_ENV=production",
      "SESSION_SECRET=0123456789abcdef0123456789abcdef",
      "SETUP_ENABLE_SSH=false",
    ].join("\n"),
  );

  const result = runSetupSnippet(`
    ENV_FILE="${envFile}"
    require_root() { :; }
    detect_os() { OS_ID=ubuntu; OS_VERSION_CODENAME=jammy; }
    install_base_packages() { printf 'install_base_packages\\n' >>"${mutationLog}"; }
    ensure_ssh_server_installed() { printf 'ensure_ssh_server_installed\\n' >>"${mutationLog}"; }
    install_docker() { printf 'install_docker\\n' >>"${mutationLog}"; }
    configure_ssh() { printf 'configure_ssh\\n' >>"${mutationLog}"; }
    configure_ufw() { printf 'configure_ufw\\n' >>"${mutationLog}"; }
    show_next_steps() { printf 'show_next_steps\\n' >>"${mutationLog}"; }
    set +e
    main
    status=$?
    set -e
    printf '%s' "$status"
  `);

  assert.equal(result.stdout, "1");
  assert.match(result.stderr, /SETUP_CONFIRM=yes/);

  const mutationContent = fs.existsSync(mutationLog)
    ? await fs.promises.readFile(mutationLog, "utf8")
    : "";
  assert.equal(mutationContent, "");
});

test("setup bootstrap prints a preflight summary with the resolved SSH migration plan", () => {
  const result = runSetupSnippet(`
    NODE_ENV=production
    SESSION_SECRET_ROTATED=true
    SETUP_ENABLE_SSH=true
    SETUP_SSH_PORT=2222
    SETUP_SSH_TARGET_USER=deploy
    SETUP_SSH_KEY_ONLY=true
    SETUP_SSH_PERMIT_ROOT_LOGIN=no
    CURRENT_SSH_PORT_BEFORE_CHANGES=22
    print_setup_summary
  `);

  assertSuccess(result);
  assert.match(result.stderr, /Setup summary:/);
  assert.match(result.stderr, /SESSION_SECRET: generated strong value during preflight/);
  assert.match(result.stderr, /SSH target user: deploy/);
  assert.match(result.stderr, /Existing SSH port: 22/);
  assert.match(result.stderr, /Target SSH port: 2222/);
  assert.match(result.stderr, /keep 22\/tcp open during migration and add 2222\/tcp/);
});

test("setup bootstrap prints loopback and local IP URLs in the completion summary", () => {
  const result = runSetupSnippet(`
    SETUP_ENABLE_SSH=false
    detect_primary_ipv4() { printf '%s' '192.168.56.10'; }
    show_next_steps
  `);

  assertSuccess(result);
  assert.match(result.stdout, /Loopback URL: https:\/\/127\.0\.0\.1\//);
  assert.match(result.stdout, /Local IP: 192\.168\.56\.10/);
  assert.match(result.stdout, /Local IP URL: https:\/\/192\.168\.56\.10\//);
  assert.match(result.stdout, /VMware NAT note:/);
});

test("setup bootstrap requires SETUP_SSH_TARGET_USER when SSH is enabled and no sudo user can be inferred", () => {
  const result = runSetupSnippet(`
    unset SUDO_USER
    SETUP_ENABLE_SSH=true
    SETUP_SSH_PORT=2222
    unset SETUP_SSH_TARGET_USER
    SETUP_SSH_KEY_ONLY=false
    SETUP_SSH_PERMIT_ROOT_LOGIN=no
    apply_setup_defaults
    set +e
    validate_setup_env
    status=$?
    set -e
    printf '%s' "$status"
  `);

  assert.equal(result.stdout, "1");
  assert.match(result.stderr, /SETUP_SSH_TARGET_USER/);
});

test("setup bootstrap auto-fills a blank SETUP_SSH_TARGET_USER in .env from SUDO_USER", async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "setup-bootstrap-ssh-user-"));
  const envFile = path.join(tempDir, ".env");

  await fs.promises.writeFile(
    envFile,
    [
      "NODE_ENV=production",
      "SESSION_SECRET=0123456789abcdef0123456789abcdef",
      "SETUP_ENABLE_SSH=true",
      "SETUP_SSH_PORT=2222",
      "SETUP_SSH_TARGET_USER=",
      "SETUP_SSH_KEY_ONLY=false",
      "SETUP_SSH_PERMIT_ROOT_LOGIN=no",
    ].join("\n"),
  );

  const result = runSetupSnippet(`
    ENV_FILE="${envFile}"
    SUDO_USER=deploy
    preflight_setup
    printf '%s' "\${SETUP_SSH_TARGET_USER}"
  `);

  assertSuccess(result);
  assert.equal(result.stdout, "deploy");

  const envContent = await fs.promises.readFile(envFile, "utf8");
  assert.match(envContent, /^SETUP_SSH_TARGET_USER=deploy$/m);
});

test("setup bootstrap rejects placeholder and web SSH ports", () => {
  for (const port of ["10100", "80", "443"]) {
    const result = runSetupSnippet(`
      SETUP_ENABLE_SSH=true
      SETUP_SSH_PORT=${port}
      SETUP_SSH_TARGET_USER=deploy
      SETUP_SSH_KEY_ONLY=false
      SETUP_SSH_PERMIT_ROOT_LOGIN=no
      set +e
      validate_setup_env
      status=$?
      set -e
      printf '%s' "$status"
    `);

    assert.equal(result.stdout, "1");
    assert.match(result.stderr, new RegExp(port));
  }
});

test("setup bootstrap tells the user to use a real SSH port when the placeholder remains", () => {
  const result = runSetupSnippet(`
    SETUP_ENABLE_SSH=true
    SETUP_SSH_PORT=10100
    SETUP_SSH_TARGET_USER=deploy
    SETUP_SSH_KEY_ONLY=false
    SETUP_SSH_PERMIT_ROOT_LOGIN=no
    set +e
    validate_setup_env
    status=$?
    set -e
    printf '%s' "$status"
  `);

  assert.equal(result.stdout, "1");
  assert.match(result.stderr, /2222/);
  assert.match(result.stderr, /real SSH port/i);
});

test("setup bootstrap rejects root as the SSH target user unless root login is explicitly allowed", () => {
  const result = runSetupSnippet(`
    SETUP_ENABLE_SSH=true
    SETUP_SSH_PORT=2222
    SETUP_SSH_TARGET_USER=root
    SETUP_SSH_KEY_ONLY=false
    SETUP_SSH_PERMIT_ROOT_LOGIN=no
    set +e
    validate_setup_env
    status=$?
    set -e
    printf '%s' "$status"
  `);

  assert.equal(result.stdout, "1");
  assert.match(result.stderr, /root/i);
});

test("setup bootstrap rejects insecure authorized_keys ownership or permissions for key-only SSH", async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "setup-bootstrap-key-only-"));
  const sshDir = path.join(tempDir, ".ssh");
  const authorizedKeysFile = path.join(sshDir, "authorized_keys");

  await fs.promises.mkdir(sshDir, { recursive: true });
  await fs.promises.writeFile(authorizedKeysFile, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey bootstrap@test\n");
  await fs.promises.chmod(sshDir, 0o777);
  await fs.promises.chmod(authorizedKeysFile, 0o666);

  const result = runSetupSnippet(
    `
      getent() {
        if [[ "$1" == "passwd" && "$2" == "deploy" ]]; then
          printf 'deploy:x:%s:%s:Deploy User:%s:/bin/bash\\n' "\${TEST_UID}" "\${TEST_GID}" "\${TEST_HOME}"
          return 0
        fi

        command getent "$@"
      }

      SETUP_ENABLE_SSH=true
      SETUP_SSH_PORT=2222
      SETUP_SSH_TARGET_USER=deploy
      SETUP_SSH_KEY_ONLY=true
      SETUP_SSH_PERMIT_ROOT_LOGIN=no
      set +e
      validate_setup_env
      status=$?
      set -e
      printf '%s' "$status"
    `,
    {
      env: {
        TEST_GID: String(process.getgid?.() ?? 0),
        TEST_HOME: tempDir,
        TEST_UID: String(process.getuid?.() ?? 0),
      },
    },
  );

  assert.equal(result.stdout, "1");
  assert.match(result.stderr, /(permissions|ownership)/i);
});

test("setup bootstrap replaces a weak SESSION_SECRET in .env with a strong generated value", async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "setup-bootstrap-secret-"));
  const envFile = path.join(tempDir, ".env");

  await fs.promises.writeFile(
    envFile,
    ["PORT=3000", "SESSION_SECRET=change-me", "SETUP_ENABLE_SSH=false"].join("\n"),
  );

  const result = runSetupSnippet(`
    ENV_FILE="${envFile}"
    ensure_strong_session_secret
    read_session_secret_from_env_file
  `);

  assertSuccess(result);
  assert.equal(result.stdout === "change-me", false);
  assert.match(result.stdout, /^[a-f0-9]{64}$/);

  const envContent = await fs.promises.readFile(envFile, "utf8");
  assert.match(envContent, /^SESSION_SECRET=[a-f0-9]{64}$/m);
});

test("setup bootstrap adds firewall rules without resetting ufw and keeps the current SSH port open", () => {
  const result = runSetupSnippet(`
    ensure_ufw_forward_policy() { :; }
    ensure_docker_user_chain() { :; }
    detect_current_ssh_port() { printf '%s' '2222'; }
    CURRENT_SSH_PORT_BEFORE_CHANGES=22
    ufw() { printf '%s\\n' "$*"; }
    SETUP_ENABLE_SSH=true
    SETUP_SSH_PORT=2222
    configure_ufw
  `);

  assertSuccess(result);
  assert.match(result.stdout, /^allow 22\/tcp$/m);
  assert.match(result.stdout, /^allow 2222\/tcp$/m);
  assert.match(result.stdout, /^allow 80\/tcp$/m);
  assert.match(result.stdout, /^allow 443\/tcp$/m);
  assert.match(result.stdout, /^route allow proto tcp from any to any port 80$/m);
  assert.match(result.stdout, /^route allow proto tcp from any to any port 443$/m);
  assert.doesNotMatch(result.stdout, /--force reset/);
  assert.doesNotMatch(result.stdout, /^default /m);
  assert.doesNotMatch(result.stdout, /^delete /m);
});

test("setup bootstrap backs up ufw files and refreshes the managed Docker forwarding block", async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "setup-bootstrap-ufw-backup-"));
  const defaultsFile = path.join(tempDir, "ufw-defaults");
  const afterRulesFile = path.join(tempDir, "after.rules");

  await fs.promises.writeFile(defaultsFile, 'DEFAULT_FORWARD_POLICY="DROP"\n');
  await fs.promises.writeFile(
    afterRulesFile,
    [
      "# custom rule",
      "# BEGIN DOCKER UFW RULES",
      "# stale managed rule",
      "# END DOCKER UFW RULES",
    ].join("\n"),
  );

  const result = runSetupSnippet(`
    UFW_DEFAULTS_FILE="${defaultsFile}"
    UFW_AFTER_RULES_FILE="${afterRulesFile}"
    UFW_BACKUP_SUFFIX="fixture"
    ufw() { :; }
    SETUP_ENABLE_SSH=false
    configure_ufw
  `);

  assertSuccess(result);

  const defaultsBackup = await fs.promises.readFile(
    `${defaultsFile}.integrated-project.bak.fixture`,
    "utf8",
  );
  const afterRulesBackup = await fs.promises.readFile(
    `${afterRulesFile}.integrated-project.bak.fixture`,
    "utf8",
  );
  const rewrittenDefaults = await fs.promises.readFile(defaultsFile, "utf8");
  const rewrittenAfterRules = await fs.promises.readFile(afterRulesFile, "utf8");

  assert.match(defaultsBackup, /DEFAULT_FORWARD_POLICY="DROP"/);
  assert.match(afterRulesBackup, /# stale managed rule/);
  assert.match(rewrittenDefaults, /DEFAULT_FORWARD_POLICY="ACCEPT"/);
  assert.match(rewrittenAfterRules, /# custom rule/);
  assert.equal((rewrittenAfterRules.match(/# BEGIN DOCKER UFW RULES/g) ?? []).length, 1);
  assert.doesNotMatch(rewrittenAfterRules, /# stale managed rule/);
  assert.match(rewrittenAfterRules, /:DOCKER-USER - \[0:0\]/);
});

test("setup existing-vps mode prepares runtime env without host mutation", async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "setup-existing-vps-"));
  const envFile = path.join(tempDir, ".env");
  const envExample = path.join(tempDir, ".env.example");
  const mutationLog = path.join(tempDir, "mutations.log");

  await fs.promises.writeFile(
    envExample,
    [
      "PORT=3000",
      "SESSION_SECRET=change-me",
      "SETUP_ENABLE_SSH=true",
      "SETUP_SSH_PORT=10100",
      "SETUP_CONFIRM=",
    ].join("\n"),
  );

  const result = runSetupSnippet(`
    ENV_FILE="${envFile}"
    ENV_EXAMPLE="${envExample}"
    require_root() { printf 'require_root\\n' >>"${mutationLog}"; return 1; }
    detect_os() { printf 'detect_os\\n' >>"${mutationLog}"; return 1; }
    install_base_packages() { printf 'install_base_packages\\n' >>"${mutationLog}"; return 1; }
    ensure_ssh_server_installed() { printf 'ensure_ssh_server_installed\\n' >>"${mutationLog}"; return 1; }
    install_docker() { printf 'install_docker\\n' >>"${mutationLog}"; return 1; }
    configure_ssh() { printf 'configure_ssh\\n' >>"${mutationLog}"; return 1; }
    configure_ufw() { printf 'configure_ufw\\n' >>"${mutationLog}"; return 1; }
    show_next_steps() { printf 'show_next_steps\\n' >>"${mutationLog}"; return 1; }
    set +e
    main existing-vps
    status=$?
    set -e
    printf '%s' "$status"
  `);

  assertSuccess(result);
  assert.match(result.stdout, /Existing VPS env ready\./);

  const envContent = await fs.promises.readFile(envFile, "utf8");
  assert.match(envContent, /^NODE_ENV=production$/m);
  assert.match(envContent, /^SESSION_SECRET=[a-f0-9]{64}$/m);
  assert.match(envContent, /^SETUP_ENABLE_SSH=false$/m);
  assert.match(envContent, /^NGINX_HTTP_PORT=8080$/m);
  assert.match(envContent, /^NGINX_HTTPS_PORT=8443$/m);

  const mutationContent = fs.existsSync(mutationLog)
    ? await fs.promises.readFile(mutationLog, "utf8")
    : "";
  assert.equal(mutationContent, "");
});

test("setup rejects unknown modes before attempting bootstrap work", () => {
  const result = runSetupSnippet(`
    require_root() { printf 'require_root was called' >&2; return 1; }
    set +e
    main not-a-real-mode
    status=$?
    set -e
    printf '%s' "$status"
  `);

  assert.equal(result.stdout, "1");
  assert.match(result.stderr, /unknown setup mode/i);
  assert.doesNotMatch(result.stderr, /require_root was called/);
});
