#!/usr/bin/env node
// Upload the Play bundle to a testing track, like ios/upload.sh does for TestFlight.
//
//   node android/upload.mjs [track]          track: internal (default), alpha, beta, production
//
// Needs a Google Play service account key (JSON) with release rights for this app, kept outside the
// repo at ~/.android-keys/play-service-account.json (or FORKSPACE_PLAY_KEY). Build first with
// android/release.sh. Release notes come from this version's section of CHANGELOG.md.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const PKG = 'com.nikhils4.forkspace';
const track = process.argv[2] || 'internal';
const keyPath = process.env.FORKSPACE_PLAY_KEY || path.join(os.homedir(), '.android-keys', 'play-service-account.json');
const aab = path.join(HERE, 'app/build/outputs/bundle/release/app-release.aab');
const version = JSON.parse(fs.readFileSync(path.join(HERE, '../package.json'), 'utf8')).version;
const die = (m) => (console.error(`\n  ${m}\n`), process.exit(1));

if (!fs.existsSync(keyPath)) die(`No Play key at ${keyPath}. See android/README.md.`);
if (!fs.existsSync(aab)) die('No bundle yet. Run android/release.sh first.');

// This version's notes, as plain text (Play allows 500 characters per language).
function notes() {
  const log = fs.readFileSync(path.join(HERE, '../CHANGELOG.md'), 'utf8');
  const m = log.match(new RegExp(`## ${version.replace(/\./g, '\\.')}\\n([\\s\\S]*?)(?=\\n## |$)`));
  const lines = (m?.[1] ?? '').split('\n').filter((l) => l.startsWith('- ')).map((l) => '• ' + l.slice(2).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`/g, ''));
  let out = '';
  for (const l of lines) if ((out + l + '\n').length <= 500) out += l + '\n';
  return out.trim() || `Forkspace ${version}`;
}

async function token() {
  const sa = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const head = enc({ alg: 'RS256', typ: 'JWT' });
  const body = enc({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 });
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), sa.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${body}.${sig}` }),
  });
  const j = await res.json();
  if (!j.access_token) die(`Google refused the key: ${j.error_description || j.error || res.status}`);
  return j.access_token;
}

const auth = await token();
const api = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PKG}/edits`;
async function call(method, url, body, type = 'application/json') {
  const res = await fetch(url, { method, headers: { authorization: `Bearer ${auth}`, 'content-type': type }, body });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try { msg = JSON.parse(text).error?.message ?? text; } catch {}
    die(`Play said no (${res.status}): ${msg}`);
  }
  return text ? JSON.parse(text) : {};
}

const edit = await call('POST', api, '{}');
console.log(`Uploading Forkspace ${version} to the ${track} track…`);
const bundle = await call('POST', `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PKG}/edits/${edit.id}/bundles?uploadType=media`, fs.readFileSync(aab), 'application/octet-stream');
await call('PUT', `${api}/${edit.id}/tracks/${track}`, JSON.stringify({
  track,
  releases: [{ name: `${version} (${bundle.versionCode})`, versionCodes: [String(bundle.versionCode)], status: 'completed', releaseNotes: [{ language: 'en-US', text: notes() }] }],
}));
await call('POST', `${api}/${edit.id}:commit`);
console.log(`\n  Uploaded ${version} (${bundle.versionCode}). Testers on the ${track} track get it from Play.\n`);
