// Small Web Crypto helpers: token encryption, HMAC signatures, random ids.

const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function randomId(bytes = 16): string {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  return toB64(arr).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

/** PKCE (RFC 7636, S256): a random verifier and its challenge, base64url(SHA-256(verifier)). */
export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomId(32); // 43 base64url chars, within the 43–128 allowed
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = toB64(digest).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { verifier, challenge };
}

export async function hmacHex(secret: string, data: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(data));
  return toHex(sig);
}

/**
 * Verify Notion's X-Notion-Signature header: "sha256=" + HMAC-SHA256(rawBody, verification_token).
 * Always pass the raw request body, not re-serialised JSON.
 */
export async function verifyNotionSignature(rawBody: string, header: string | null, token: string): Promise<boolean> {
  if (!header || !token) return false;
  const expected = "sha256=" + (await hmacHex(token, rawBody));
  return safeEqual(expected, header);
}

// ---- AES-GCM encryption for tokens stored in D1 ----------------------------

async function aesKey(b64Key: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", fromB64(b64Key), "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Returns "iv.ciphertext" (both base64). */
export async function encrypt(plain: string, b64Key: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(b64Key), enc.encode(plain));
  return `${toB64(iv)}.${toB64(ct)}`;
}

export async function decrypt(blob: string, b64Key: string): Promise<string> {
  const [iv, ct] = blob.split(".");
  if (!iv || !ct) throw new Error("Malformed encrypted value");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv) }, await aesKey(b64Key), fromB64(ct));
  return dec.decode(pt);
}

// ---- Signed session cookie ---------------------------------------------------

const SESSION_DAYS = 30;

export async function makeSession(userId: string, secret: string): Promise<string> {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const payload = `${userId}.${exp}`;
  return `${payload}.${await hmacHex(secret, payload)}`;
}

export async function readSession(value: string | undefined, secret: string): Promise<string | null> {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  if (Number(exp) < Date.now()) return null;
  const expected = await hmacHex(secret, `${userId}.${exp}`);
  return safeEqual(expected, sig) ? userId : null;
}
