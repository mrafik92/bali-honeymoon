#!/usr/bin/env node
// Encrypts content/<slug>/vault.plain.json (git-ignored) into vault.enc.json,
// which is safe to commit: AES-256-GCM, key from the passphrase via PBKDF2-SHA256.
// The page decrypts it in the browser with WebCrypto.
//
//   node scripts/seal-vault.mjs content/<slug> "<passphrase>"

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes, pbkdf2Sync, createCipheriv } from "node:crypto";

const [dir, pass] = process.argv.slice(2);
if (!dir || !pass) { console.error('Usage: seal-vault.mjs content/<slug> "<passphrase>"'); process.exit(2); }
const plain = JSON.stringify(JSON.parse(readFileSync(join(dir, "vault.plain.json"), "utf8")));
const iter = 310000, salt = randomBytes(16), iv = randomBytes(12);
const key = pbkdf2Sync(pass.trim().toLowerCase(), salt, iter, 32, "sha256");
const cipher = createCipheriv("aes-256-gcm", key, iv);
const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final(), cipher.getAuthTag()]); // WebCrypto expects the tag appended
const b64 = (b) => b.toString("base64");
writeFileSync(join(dir, "vault.enc.json"), JSON.stringify({ salt: b64(salt), iv: b64(iv), ct: b64(ct), iter }, null, 1) + "\n");
console.error(`sealed ${JSON.parse(plain).length} items into ${join(dir, "vault.enc.json")}`);
