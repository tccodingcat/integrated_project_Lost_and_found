# Setup

Use `sudo bash setup.sh` on Debian or Ubuntu.

Use `bash setup.sh existing-vps` when the VPS is already provisioned and you only want a runtime `.env` with a strong `SESSION_SECRET`.

[Back to README](../README.md)

## Modes

- `bootstrap` is the default mode behind `sudo bash setup.sh`. It performs full host bootstrap.
- `existing-vps` is env-only. It creates or repairs `.env`, defaults `NODE_ENV=production`, forces `SETUP_ENABLE_SSH=false`, and replaces a weak `SESSION_SECRET` with a generated strong value.

## First Run

- The first run creates `.env` from `.env.example`.
- The script exits before host mutation on that first run.

## Required Values

- `SETUP_SSH_TARGET_USER` is auto-filled from the current `sudo` user when setup can detect one; otherwise it must be an existing admin account if SSH bootstrap is enabled.
- `SETUP_SSH_PORT` must be a real port, not `10100`.
- `SESSION_SECRET` must be strong; weak values are replaced during preflight.

## Placeholder Handling

- If `SETUP_SSH_PORT=10100` remains unchanged, setup fails and tells you to use a real SSH port such as `2222`.
- If `SETUP_SSH_TARGET_USER` is empty, setup auto-fills it from the current `sudo` user when possible.
- If no safe `sudo` user can be detected, setup fails and tells you to set the existing admin account that already has the SSH key.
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
- The app serves Bootstrap locally from `/vendor/bootstrap`, so initial page rendering does not require public CDN or Google Fonts reachability.

## VMware Host Helper

If your host is Windows and the guest runs in VMware, use:

```bat
scripts\vmware-access.bat
```

- the helper finds a VMX automatically from the script folder, current folder, or common VMware locations
- the helper lists detected guest IP candidates first
- if multiple VMX files are found, it asks you to choose one
- it asks you to choose the SSH user, such as `deploy`
- it asks you to choose the network mode, such as `nat` or `bridged`
- it asks you to choose the IP to use when more than one is available
- `nat` labels the guest IP as a NAT address
- `bridged` labels the guest IP as a LAN address
- the script asks before copying the web and SSH summary to the clipboard
