// Shared helpers for the browser walkthroughs: sign-in with two-factor codes,
// reading the emails the app "sent" (the file email driver writes them to disk),
// and the check/summary plumbing.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const PORT = process.env.E2E_PORT || "3100";
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.E2E_OUT || path.join(import.meta.dirname, ".out");
const MAIL_DIR = path.join(OUT, "mail");
const FILES_DIR = path.join(OUT, "files");
const BACKUP_DIR = path.join(OUT, "backups");
const SHOTS = path.join(OUT, "shots");
const STATE = path.join(OUT, "state.json");
const PW = "demo-password-123";
const DATABASE_URL = process.env.E2E_DATABASE_URL || "postgres://postgres:postgres@localhost:5432/tde_e2e";
const STAGING_DATABASE_URL = `${DATABASE_URL}_staging`;
const APP_SECRET = "walkthrough-secret-0123456789abcdef0123456789";
const WEBHOOK_SECRET = "whsec_d2Fsa3Rocm91Z2gtd2ViaG9vay1zZWNyZXQtMDEyMzQ1Njc4OQ==";

// ---- state shared between scripts that run against the same database -------

const readState = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {});
const writeState = (patch) => fs.writeFileSync(STATE, JSON.stringify({ ...readState(), ...patch }, null, 1));

// ---- checks ------------------------------------------------------------------

const results = [];
const seen = (locator, timeout = 6000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const gone = (locator, timeout = 6000) => locator.first().waitFor({ state: "detached", timeout }).then(() => true, () => false);
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(ok ? "  PASS" : "  FAIL", name, ok ? "" : detail);
}
const section = (title) => console.log(`\n-- ${title}`);
const notFound = (page) => seen(page.getByRole("heading", { name: "Nothing here" }));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls until the function returns something truthy, or gives up and returns the last value. */
async function until(fn, { timeout = 15000, every = 300 } = {}) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    last = await fn();
    if (last || Date.now() > end) return last;
    await sleep(every);
  }
}

/** Fetches a URL with the page's own session and returns the status, headers and body text. */
const download = (page, url) =>
  page.evaluate(async (u) => {
    const r = await fetch(u, { redirect: "follow" });
    return { status: r.status, url: r.url, type: r.headers.get("content-type") || "", disposition: r.headers.get("content-disposition") || "", body: await r.text() };
  }, url);

/**
 * A request made outside the browser, with the page's session cookie when a
 * page is given and none otherwise. Redirects are not followed, so the address
 * a file link redirects to can be read. (The browser's own fetch hides it, and
 * Playwright's request API will not send a Secure cookie over plain http.)
 */
async function raw(page, url, init = {}) {
  const jar = page ? (await page.context().cookies()).filter((c) => c.name.startsWith("tde_")) : [];
  const headers = { ...(init.headers || {}) };
  if (jar.length) headers.cookie = jar.map((c) => `${c.name}=${c.value}`).join("; ");
  const res = await fetch(url.startsWith("http") ? url : BASE + url, { redirect: "manual", ...init, headers });
  const buffer = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), buffer, text: buffer.toString("utf8") };
}

// ---- two-factor codes (RFC 6238) ----------------------------------------------

function base32Decode(text) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of text.toUpperCase().replace(/[\s=-]/g, "")) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function codeAtStep(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = crypto.createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const number = ((digest[offset] & 127) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(number % 1_000_000).padStart(6, "0");
}

/**
 * The next code for a person that the server has not seen yet. The server
 * refuses a code it already accepted, and accepts the current 30-second step
 * and the one either side, so a second sign-in inside the same step uses the
 * following step's code, and a third waits.
 */
async function nextCode(email) {
  const state = readState();
  const secret = state.secrets?.[email];
  if (!secret) throw new Error(`No two-factor secret is known for ${email}`);
  const last = state.lastStep?.[email] ?? 0;
  let now = Math.floor(Date.now() / 30000);
  const step = Math.max(now, last + 1);
  while (step > now + 1) {
    await sleep(1000);
    now = Math.floor(Date.now() / 30000);
  }
  writeState({ lastStep: { ...(state.lastStep ?? {}), [email]: step } });
  return codeAtStep(secret, step);
}

const rememberSecret = (email, secret) => writeState({ secrets: { ...(readState().secrets ?? {}), [email]: secret.replace(/\s/g, "") } });
const forgetSecret = (email) => {
  const secrets = { ...(readState().secrets ?? {}) };
  delete secrets[email];
  writeState({ secrets });
};
const knowsSecret = (email) => Boolean(readState().secrets?.[email]);

// ---- signing in ------------------------------------------------------------------

/** On /account/two-factor: starts set-up, reads the key, confirms with a code. Returns the recovery codes shown. */
async function setUpTwoFactor(page, email, { follow = true } = {}) {
  const start = page.getByRole("button", { name: "Set up two-factor sign-in" });
  if (await seen(start, 3000)) await start.click();
  const key = (await page.locator("[data-totp-key]").innerText({ timeout: 10000 })).replace(/\s/g, "");
  rememberSecret(email, key);
  await page.getByLabel("6-digit code").fill(await nextCode(email));
  await page.getByRole("button", { name: "Switch on two-factor sign-in" }).click();
  const box = page.locator("[data-recovery-codes]");
  await box.waitFor({ timeout: 10000 });
  const codes = (await box.locator("li").allInnerTexts()).map((c) => c.trim());
  if (follow) {
    await page.getByRole("link", { name: "I have saved them, continue" }).click();
    await page.waitForURL((u) => u.pathname !== "/account/two-factor", { timeout: 15000 });
  }
  return codes;
}

/** Enters the password, then whatever the account still needs: a code, or first-time two-factor set-up. */
async function signIn(page, email, password = PW) {
  await page.goto(BASE + "/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.pathname !== "/login", { timeout: 15000 });
  if (new URL(page.url()).pathname === "/login/verify") {
    await page.getByLabel("Code").fill(await nextCode(email));
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 });
  }
  await settled(page);
  if (new URL(page.url()).pathname === "/account/two-factor" && !knowsSecret(email)) {
    await setUpTwoFactor(page, email);
    await settled(page);
  }
  return page;
}

/**
 * Waits until the page after sign-in is the real one. A role that requires
 * two-factor is redirected to set-up while the first page streams in, so the
 * address alone is not enough: wait for the navigation that only renders for a
 * signed-in person who is through every step, or for the set-up page itself.
 */
async function settled(page) {
  await page.waitForFunction(
    () => {
      const path = location.pathname;
      if (path.startsWith("/account")) return document.querySelector("main button, main form, button") !== null;
      if (path.startsWith("/login")) return false;
      return document.querySelector("aside a[href]") !== null || [...document.querySelectorAll("header button")].some((b) => /Sign out/.test(b.textContent || ""));
    },
    null,
    { timeout: 20000 },
  );
  await page.waitForLoadState("networkidle");
}

/** A new browser context signed in as this person. Returns the page; `page.context()` gives the context. */
async function login(browser, email, password = PW) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await signIn(page, email, password);
  return page;
}

const signOut = async (page) => {
  if ((await page.getByRole("button", { name: "Sign out" }).count()) === 0) await page.goto(BASE + "/account");
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.waitForURL("**/login**", { timeout: 15000 });
};

// ---- email the app sent -----------------------------------------------------------

function mailbox() {
  if (!fs.existsSync(MAIL_DIR)) return [];
  return fs
    .readdirSync(MAIL_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(MAIL_DIR, f), "utf8")));
}

/** Waits for an email to this address whose subject matches. The worker sends within a second or two. */
async function waitForMail(to, subject = /./, { timeout = 20000, after = 0 } = {}) {
  return until(() => mailbox().slice(after).reverse().find((m) => String(m.to).toLowerCase().includes(to.toLowerCase()) && subject.test(m.subject)), { timeout });
}
const mailCount = () => mailbox().length;
/** The first link in an email's text that points at a path starting with the prefix. */
const linkIn = (mail, prefix) => (mail?.text.match(new RegExp(`https?://[^\\s]+${prefix}[^\\s]*`)) || [])[0] || null;

// ---- wrap-up ----------------------------------------------------------------------

function watch(page, who, errors) {
  page.on("pageerror", (e) => errors.push(`${who} pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/status of 40[134]|404 \(Not Found\)|403 \(Forbidden\)|413/.test(m.text())) errors.push(`${who} console: ${m.text().slice(0, 200)}`);
  });
}

/** Prints the totals, fails on any failed check, browser error or server error, and exits. */
async function finish(browser, errors = []) {
  await browser.close();
  const serverLog = ["app.log", "worker.log"].map((f) => (fs.existsSync(path.join(OUT, f)) ? fs.readFileSync(path.join(OUT, f), "utf8") : "")).join("\n");
  const serverErrors = serverLog.split("\n").filter((line) => /(^|\s)(Error|TypeError|ReferenceError|Unhandled|ECONNREFUSED|failed:|DeprecationWarning)/.test(line) && !/expected-by-walkthrough/.test(line));
  const failed = results.filter((r) => !r.ok);
  console.log(`\nbrowser errors: ${errors.length}${errors.length ? "\n  " + errors.join("\n  ") : ""}`);
  console.log(`server errors: ${serverErrors.length}${serverErrors.length ? "\n  " + serverErrors.slice(0, 12).join("\n  ") : ""}`);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length || errors.length || serverErrors.length ? 2 : 0);
}

const fail = (e) => {
  console.error("STOPPED:", String(e.message || e).split("\n").slice(0, 14).join("\n"));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed before stopping`);
  process.exit(1);
};

export {
  chromium, BASE, OUT, MAIL_DIR, FILES_DIR, BACKUP_DIR, SHOTS, PW, DATABASE_URL, STAGING_DATABASE_URL, APP_SECRET, WEBHOOK_SECRET,
  readState, writeState, results, seen, gone, check, section, notFound, sleep, until, download, raw,
  codeAtStep, nextCode, rememberSecret, forgetSecret, knowsSecret, setUpTwoFactor, signIn, settled, login, signOut,
  mailbox, waitForMail, mailCount, linkIn, watch, finish, fail,
};
