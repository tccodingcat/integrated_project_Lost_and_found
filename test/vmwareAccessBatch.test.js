import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const scriptPath = path.join(process.cwd(), "scripts", "vmware-access.bat");
const docsSetupPath = path.join(process.cwd(), "docs", "setup.md");

test("vmware access batch script prompts for a guest IP and clipboard confirmation", async () => {
  const script = await fs.promises.readFile(scriptPath, "utf8");
  const ps1Path = path.join(process.cwd(), "scripts", "vmware-access.ps1");
  const ps1 = await fs.promises.readFile(ps1Path, "utf8");

  assert.match(script, /vmware-access\.ps1/i);
  assert.match(script, /powershell -NoProfile -ExecutionPolicy Bypass -File/i);
  assert.match(ps1, /vmx_path/i);
  assert.match(ps1, /helper searches common VMware locations/i);
  assert.match(ps1, /Resolve-VmxPath/i);
  assert.match(ps1, /Get-VmxSearchRoots/i);
  assert.match(ps1, /Detected VMX files:/i);
  assert.match(ps1, /Choose the VMX number to use/i);
  assert.match(ps1, /Choose the SSH user to use/i);
  assert.match(ps1, /Choose the network mode to use/i);
  assert.match(ps1, /Detected guest IP candidates:/i);
  assert.match(ps1, /Choose the IP number to use/i);
  assert.match(ps1, /Copy this summary to clipboard\?/i);
  assert.match(ps1, /getGuestIPAddress/i);
  assert.match(ps1, /Guest NAT IP/i);
  assert.match(ps1, /Guest LAN IP/i);
  assert.match(ps1, /Web access: \$webUrl/i);
  assert.match(ps1, /SSH access: \$sshUrl/i);
  assert.match(ps1, /Set-Clipboard|clip\.exe/i);
  assert.match(ps1, /Copied to clipboard\. Paste with Ctrl\+V\./i);
});

test("setup docs link the VMware host helper for NAT and bridged access", async () => {
  const docs = await fs.promises.readFile(docsSetupPath, "utf8");

  assert.match(docs, /scripts\\vmware-access\.bat/);
  assert.match(docs, /helper finds a VMX automatically/i);
  assert.match(docs, /choose the SSH user/i);
  assert.match(docs, /choose the network mode/i);
  assert.match(docs, /nat.*NAT address/i);
  assert.match(docs, /bridged.*LAN address/i);
});
