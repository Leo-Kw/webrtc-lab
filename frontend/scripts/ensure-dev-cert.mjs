import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { networkInterfaces } from "node:os";

const certDirectory = resolve("certs");
const keyFile = resolve(certDirectory, "localhost-key.pem");
const certFile = resolve(certDirectory, "localhost.pem");
const hostsFile = resolve(certDirectory, "hosts.txt");
const hosts = new Set(["localhost", "127.0.0.1", "::1"]);

for (const addresses of Object.values(networkInterfaces())) {
  for (const address of addresses ?? []) {
    if (address.family === "IPv4" && !address.internal) hosts.add(address.address);
  }
}

const hostList = [...hosts].sort();
const hostManifest = `${hostList.join("\n")}\n`;

if (
  existsSync(keyFile) &&
  existsSync(certFile) &&
  existsSync(hostsFile) &&
  readFileSync(hostsFile, "utf8") === hostManifest
) {
  process.exit(0);
}

mkdirSync(certDirectory, { recursive: true });
const result = spawnSync("mkcert", [
  "-key-file",
  keyFile,
  "-cert-file",
  certFile,
  ...hostList,
], { stdio: "inherit" });

if (result.error) {
  console.error("无法生成 HTTPS 开发证书，请先安装 mkcert 并确保它在 PATH 中。");
  process.exit(1);
}

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

writeFileSync(hostsFile, hostManifest);
