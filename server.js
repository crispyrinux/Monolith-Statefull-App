/**
 * server.js
 * ============================================================
 * PACS262521 — Pengembangan Perangkat Lunak Scalable
 * Monolithic Stateful Web Application
 *
 * Architecture:
 *   - Pure Node.js HTTP server (no framework)
 *   - Single-path routing via /server.js?action=...
 *   - MySQL database via mysql2
 *   - Server-side session stored in RAM (Map)
 *   - HttpOnly cookie carries the session ID
 * ============================================================
 */

'use strict';

require('dotenv').config();

const http    = require('http');
const fs      = require('fs');
const path    = require('path');
const crypto  = require('crypto');
const url     = require('url');
const mysql   = require('mysql2/promise');

// ============================================================
// 1. CONFIGURATION
// ============================================================

const PORT    = parseInt(process.env.PORT || '8080', 10);
const DB_HOST = process.env.DB_HOST     || 'localhost';
const DB_PORT = parseInt(process.env.DB_PORT || '3306', 10);
const DB_USER = process.env.DB_USER     || 'root';
const DB_PASS = process.env.DB_PASSWORD || '';
const DB_NAME = process.env.DB_NAME     || 'poetry_db';

// ============================================================
// 2. IN-MEMORY SESSION STORE
//
//   sessions Map structure:
//     sessionId (string) → { userId: number, username: string }
//
//   This is intentionally in RAM.
//   Restarting the process clears all sessions — by design.
// ============================================================

const sessions = new Map();

// ============================================================
// 3. MYSQL CONNECTION POOL
// ============================================================

const pool = mysql.createPool({
  host              : DB_HOST,
  port              : DB_PORT,
  user              : DB_USER,
  password          : DB_PASS,
  database          : DB_NAME,
  waitForConnections: true,
  connectionLimit   : 10,
  queueLimit        : 0,
});

// ============================================================
// 4. PASSWORD HASHING (using Node.js built-in crypto)
//
//   PBKDF2 with SHA-512, 100 000 iterations, 64-byte output.
//   Format stored in DB: "iterations:salt_hex:hash_hex"
//   This is a well-known adaptive hashing approach.
// ============================================================

const PBKDF2_ITERATIONS  = 100_000;
const PBKDF2_KEYLEN      = 64;      // bytes
const PBKDF2_DIGEST      = 'sha512';
const SALT_BYTES         = 32;

/**
 * Hash a plaintext password.
 * Returns a string safe for storage.
 */
function hashPassword(plaintext) {
  const salt   = crypto.randomBytes(SALT_BYTES).toString('hex');
  const hash   = crypto.pbkdf2Sync(
    plaintext,
    salt,
    PBKDF2_ITERATIONS,
    PBKDF2_KEYLEN,
    PBKDF2_DIGEST,
  ).toString('hex');
  return `${PBKDF2_ITERATIONS}:${salt}:${hash}`;
}

/**
 * Verify a plaintext password against a stored hash string.
 * Returns true if they match, false otherwise.
 */
function verifyPassword(plaintext, stored) {
  try {
    const [iterStr, salt, storedHash] = stored.split(':');
    const iterations = parseInt(iterStr, 10);
    const hash = crypto.pbkdf2Sync(
      plaintext,
      salt,
      iterations,
      PBKDF2_KEYLEN,
      PBKDF2_DIGEST,
    ).toString('hex');
    // Constant-time comparison to mitigate timing attacks
    return crypto.timingSafeEqual(
      Buffer.from(hash,       'hex'),
      Buffer.from(storedHash, 'hex'),
    );
  } catch {
    return false;
  }
}

// ============================================================
// 5. SESSION ID GENERATION
// ============================================================

/**
 * Generate a cryptographically random session ID.
 * 32 random bytes → 64 hex characters.
 */
function generateSessionId() {
  return crypto.randomBytes(32).toString('hex');
}

// ============================================================
// 6. NO_ID GENERATION
//
//   Format: USR-000001, USR-000002, ...
//   We query MAX(no_id) from the DB and increment.
// ============================================================

/**
 * Generate the next sequential no_id.
 * Reads the current maximum from the database.
 * Uses a simple numeric suffix after "USR-".
 */
async function generateNoId(conn) {
  const [rows] = await conn.execute(
    "SELECT MAX(CAST(SUBSTRING(no_id, 5) AS UNSIGNED)) AS max_num FROM users"
  );
  const maxNum = rows[0].max_num ?? 0;
  const nextNum = maxNum + 1;
  return 'USR-' + String(nextNum).padStart(6, '0');
}

// ============================================================
// 7. COOKIE HELPERS
// ============================================================

/**
 * Parse a Cookie header string into a plain object.
 * e.g. "session_id=abc; foo=bar" → { session_id: "abc", foo: "bar" }
 */
function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key   = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    result[key] = decodeURIComponent(value);
  }
  return result;
}

/**
 * Build a Set-Cookie header value for the session cookie.
 */
function buildSessionCookie(sessionId) {
  return `session_id=${sessionId}; Path=/; HttpOnly; SameSite=Strict`;
}

/**
 * Build a Set-Cookie header value that expires the session cookie.
 */
function expireSessionCookie() {
  return 'session_id=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0';
}

// ============================================================
// 8. AUTHENTICATION HELPER
//
//   Reads the session cookie from the request,
//   looks it up in the in-memory sessions Map,
//   and returns { userId, username } or null.
// ============================================================

function getSessionUser(req) {
  const cookies   = parseCookies(req.headers['cookie']);
  const sessionId = cookies['session_id'];
  if (!sessionId) return null;
  return sessions.get(sessionId) ?? null;
}

// ============================================================
// 9. REQUEST BODY HELPER
// ============================================================

/**
 * Read and parse the JSON request body.
 * Rejects if body is too large (1 MB limit).
 * Returns parsed object or throws on malformed JSON.
 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const MAX_BYTES = 1_048_576; // 1 MB
    let raw = '';
    let bytes = 0;

    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_BYTES) {
        reject(new Error('Request body too large'));
        return;
      }
      raw += chunk.toString('utf8');
    });

    req.on('end', () => {
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });

    req.on('error', reject);
  });
}

// ============================================================
// 10. RESPONSE HELPERS
// ============================================================

/**
 * Send a JSON response.
 */
function sendJson(res, statusCode, body, extraHeaders = {}) {
  const json = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type'  : 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
    ...extraHeaders,
  });
  res.end(json);
}

// ============================================================
// 11. STATIC FILE HELPER
// ============================================================

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css' : 'text/css; charset=utf-8',
  '.js'  : 'application/javascript; charset=utf-8',
  '.ico' : 'image/x-icon',
  '.png' : 'image/png',
  '.jpg' : 'image/jpeg',
  '.svg' : 'image/svg+xml',
};

/**
 * Serve a static file from the /public directory.
 * Restricts to files inside /public to prevent path traversal.
 */
function serveStatic(req, res, filePath) {
  const publicDir  = path.resolve(__dirname, 'public');
  const absPath    = path.resolve(publicDir, filePath);

  // Security: ensure the resolved path is inside /public
  if (!absPath.startsWith(publicDir + path.sep) && absPath !== publicDir) {
    sendJson(res, 403, { success: false, message: 'Forbidden' });
    return;
  }

  fs.readFile(absPath, (err, data) => {
    if (err) {
      if (err.code === 'ENOENT') {
        sendJson(res, 404, { success: false, message: 'Not found' });
      } else {
        sendJson(res, 500, { success: false, message: 'Server error' });
      }
      return;
    }
    const ext      = path.extname(absPath).toLowerCase();
    const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mimeType });
    res.end(data);
  });
}

// ============================================================
// 12. ACTION HANDLERS
// ============================================================

// ── 12.1  REGISTER ──────────────────────────────────────────
async function handleRegister(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, message: 'Method not allowed' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (e) {
    return sendJson(res, 400, { success: false, message: e.message });
  }

  const { username, nama, password } = body ?? {};

  // Validate required fields
  if (!username || typeof username !== 'string' || username.trim() === '') {
    return sendJson(res, 400, { success: false, message: 'Field username wajib diisi' });
  }
  if (!nama || typeof nama !== 'string' || nama.trim() === '') {
    return sendJson(res, 400, { success: false, message: 'Field nama wajib diisi' });
  }
  if (!password || typeof password !== 'string' || password.length < 6) {
    return sendJson(res, 400, { success: false, message: 'Password minimal 6 karakter' });
  }

  const conn = await pool.getConnection();
  try {
    // Check whether username already exists
    const [existing] = await conn.execute(
      'SELECT id FROM users WHERE username = ? LIMIT 1',
      [username.trim()],
    );
    if (existing.length > 0) {
      return sendJson(res, 409, { success: false, message: 'Username sudah digunakan' });
    }

    // Hash the password
    const hashedPassword = hashPassword(password);

    // Generate no_id
    const noId = await generateNoId(conn);

    // Insert user
    await conn.execute(
      'INSERT INTO users (username, password, nama, no_id) VALUES (?, ?, ?, ?)',
      [username.trim(), hashedPassword, nama.trim(), noId],
    );

    return sendJson(res, 201, { success: true, message: 'Registrasi berhasil' });

  } catch (err) {
    console.error('[register] DB error:', err.message);
    return sendJson(res, 500, { success: false, message: 'Terjadi kesalahan server' });
  } finally {
    conn.release();
  }
}

// ── 12.2  LOGIN ─────────────────────────────────────────────
async function handleLogin(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, message: 'Method not allowed' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (e) {
    return sendJson(res, 400, { success: false, message: e.message });
  }

  const { username, password } = body ?? {};

  if (!username || !password) {
    return sendJson(res, 400, { success: false, message: 'Username dan password wajib diisi' });
  }

  const conn = await pool.getConnection();
  try {
    const [rows] = await conn.execute(
      'SELECT id, username, password FROM users WHERE username = ? LIMIT 1',
      [username],
    );

    if (rows.length === 0) {
      // User not found — same message as wrong password to avoid enumeration
      return sendJson(res, 401, { success: false, message: 'Username atau password salah' });
    }

    const user = rows[0];
    const passwordMatch = verifyPassword(password, user.password);

    if (!passwordMatch) {
      return sendJson(res, 401, { success: false, message: 'Username atau password salah' });
    }

    // Create session
    const sessionId = generateSessionId();
    sessions.set(sessionId, { userId: user.id, username: user.username });

    const cookie = buildSessionCookie(sessionId);

    return sendJson(
      res,
      200,
      { success: true, message: 'Login berhasil', username: user.username },
      { 'Set-Cookie': cookie },
    );

  } catch (err) {
    console.error('[login] DB error:', err.message);
    return sendJson(res, 500, { success: false, message: 'Terjadi kesalahan server' });
  } finally {
    conn.release();
  }
}

// ── 12.3  LOGOUT ────────────────────────────────────────────
function handleLogout(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, message: 'Method not allowed' });
  }

  const cookies   = parseCookies(req.headers['cookie']);
  const sessionId = cookies['session_id'];

  if (sessionId && sessions.has(sessionId)) {
    sessions.delete(sessionId);
  }

  return sendJson(
    res,
    200,
    { success: true, message: 'Logout berhasil' },
    { 'Set-Cookie': expireSessionCookie() },
  );
}

// ── 12.4  SUBMIT PUISI ──────────────────────────────────────
async function handleSubmitPuisi(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, message: 'Method not allowed' });
  }

  // Require valid session
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return sendJson(res, 401, { success: false, message: 'Sesi tidak valid. Silakan login.' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (e) {
    return sendJson(res, 400, { success: false, message: e.message });
  }

  const { judul, isi, kategori, keyword } = body ?? {};

  if (!judul || typeof judul !== 'string' || judul.trim() === '') {
    return sendJson(res, 400, { success: false, message: 'Field judul wajib diisi' });
  }
  if (!isi || typeof isi !== 'string' || isi.trim() === '') {
    return sendJson(res, 400, { success: false, message: 'Field isi wajib diisi' });
  }
  if (!kategori || typeof kategori !== 'string' || kategori.trim() === '') {
    return sendJson(res, 400, { success: false, message: 'Field kategori wajib diisi' });
  }
  if (!keyword || typeof keyword !== 'string' || keyword.trim() === '') {
    return sendJson(res, 400, { success: false, message: 'Field keyword wajib diisi' });
  }

  // userId comes from the session, NOT from the client body
  const { userId } = sessionUser;

  // tgl_submit is generated server-side
  const tglSubmit = new Date().toISOString().slice(0, 19).replace('T', ' ');

  const conn = await pool.getConnection();
  try {
    await conn.execute(
      'INSERT INTO puisi (user_id, judul, tgl_submit, isi, kategori, keyword) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, judul.trim(), tglSubmit, isi.trim(), kategori.trim(), keyword.trim()],
    );

    return sendJson(res, 201, { success: true, message: 'Puisi berhasil disubmit' });

  } catch (err) {
    console.error('[submit_puisi] DB error:', err.message);
    return sendJson(res, 500, { success: false, message: 'Terjadi kesalahan server' });
  } finally {
    conn.release();
  }
}

// ── 12.5  DAFTAR PUISI ──────────────────────────────────────
async function handleDaftarPuisi(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { success: false, message: 'Method not allowed' });
  }

  // Require valid session
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return sendJson(res, 401, { success: false, message: 'Sesi tidak valid. Silakan login.' });
  }

  // userId comes from the session
  const { userId } = sessionUser;

  const conn = await pool.getConnection();
  try {
    const [rows] = await conn.execute(
      `SELECT id, judul,
              DATE_FORMAT(tgl_submit, '%Y-%m-%d %H:%i:%s') AS tgl_submit,
              isi, kategori, keyword
       FROM puisi
       WHERE user_id = ?
       ORDER BY tgl_submit DESC`,
      [userId],
    );

    return sendJson(res, 200, { success: true, data: rows, username: sessionUser.username });

  } catch (err) {
    console.error('[daftar_puisi] DB error:', err.message);
    return sendJson(res, 500, { success: false, message: 'Terjadi kesalahan server' });
  } finally {
    conn.release();
  }
}

// ============================================================
// 13. MAIN REQUEST HANDLER
// ============================================================

async function requestHandler(req, res) {
  // Enable CORS for same-origin dev (frontend is served from this same server)
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const parsedUrl = url.parse(req.url, true);
  const pathname  = parsedUrl.pathname;
  const action    = parsedUrl.query.action;

  // ── Route: /server.js?action=... ────────────────────────
  if (pathname === '/server.js') {
    try {
      switch (action) {
        case 'register':      return await handleRegister(req, res);
        case 'login':         return await handleLogin(req, res);
        case 'logout':        return handleLogout(req, res);
        case 'submit_puisi':  return await handleSubmitPuisi(req, res);
        case 'daftar_puisi':  return await handleDaftarPuisi(req, res);
        default:
          return sendJson(res, 400, { success: false, message: 'Action tidak dikenali' });
      }
    } catch (err) {
      console.error('[handler] Unhandled error:', err.message);
      return sendJson(res, 500, { success: false, message: 'Terjadi kesalahan server' });
    }
  }

  // ── Route: / or /index.html → serve index.html ──────────
  if (pathname === '/' || pathname === '/index.html') {
    return serveStatic(req, res, 'index.html');
  }

  // ── Route: other static files under /public ─────────────
  // Strip leading slash and resolve relative to public/
  const relativePath = pathname.replace(/^\/+/, '');
  const publicDir    = path.resolve(__dirname, 'public');
  const absFilePath  = path.resolve(publicDir, relativePath);

  // Serve if it physically exists in public/
  if (absFilePath.startsWith(publicDir + path.sep) || absFilePath === publicDir) {
    return serveStatic(req, res, relativePath);
  }

  return sendJson(res, 404, { success: false, message: 'Not found' });
}

// ============================================================
// 14. SERVER STARTUP
// ============================================================

async function main() {
  // Verify DB connectivity at startup
  try {
    const conn = await pool.getConnection();
    await conn.ping();
    conn.release();
    console.log(`[db] Connected to MySQL at ${DB_HOST}:${DB_PORT}/${DB_NAME}`);
  } catch (err) {
    console.error('[db] Cannot connect to MySQL:', err.message);
    console.error('     Make sure MySQL is running and .env is configured correctly.');
    process.exit(1);
  }

  const server = http.createServer(requestHandler);

  server.listen(PORT, () => {
    console.log(`[server] Listening on http://localhost:${PORT}`);
    console.log(`[server] API endpoint: http://localhost:${PORT}/server.js?action=...`);
  });

  server.on('error', (err) => {
    console.error('[server] Error:', err.message);
    process.exit(1);
  });
}

main();
