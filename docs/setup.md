# Setup

Use `sudo bash setup.sh` on Debian or Ubuntu.

[Back to README](../README.md)

## First Run

- The first run creates `.env` from `.env.example`.
- The script exits before host mutation on that first run.

## Required Values

- `SETUP_SSH_TARGET_USER` must be an existing admin account if SSH bootstrap is enabled.
- `SETUP_SSH_PORT` must be a real port, not `10100`.
- `SESSION_SECRET` must be strong; weak values are replaced during preflight.

## Placeholder Handling

- If `SETUP_SSH_PORT=10100` remains unchanged, setup fails and tells you to use a real SSH port such as `2222`.
- If `SETUP_SSH_TARGET_USER` is empty, setup fails and tells you to set the existing admin account that already has the SSH key.
- If `SESSION_SECRET` is weak, setup rewrites `.env` with a generated strong secret before host changes.

## SSH Safety

- Key-only auth requires a non-empty `authorized_keys` file.
- The current SSH port stays open during migration.
- UFW is updated additively; it is not reset wholesale.

## Confirmation

- Interactive runs require an explicit `yes`.
- Non-interactive runs require `SETUP_CONFIRM=yes`.

## After Setup

- Verify SSH access on the new port before closing the old session.
- Remove the old SSH firewall rule manually only after the new port works.
- Start the stack with the deployment flow in [docs/deployment.md](docs/deployment.md).
