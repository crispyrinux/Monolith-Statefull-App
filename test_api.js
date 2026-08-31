/**
 * test_api.js — Run all 10 API tests against the running server.
 * Usage: node test_api.js
 */

'use strict';

const http = require('http');

const BASE = 'localhost';
const PORT = 8080;

let sessionCookie = '';
let passed = 0;
let failed = 0;

function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: BASE,
      port    : PORT,
      path    : path,
      method  : method,
      headers : {
        'Content-Type'  : 'application/json',
        'Content-Length': data ? Buffer.byteLength(data) : 0,
        ...(sessionCookie ? { 'Cookie': sessionCookie } : {}),
      },
    };

    const req = http.request(opts, (res) => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        // Capture Set-Cookie if present
        if (res.headers['set-cookie']) {
          const sc = res.headers['set-cookie'][0] || '';
          // Extract session_id=... part
          const match = sc.match(/session_id=([^;]*)/);
          if (match) {
            if (match[1] === '') {
              sessionCookie = '';   // expired
            } else {
              sessionCookie = `session_id=${match[1]}`;
            }
          }
        }
        let json;
        try { json = JSON.parse(raw); } catch { json = raw; }
        resolve({ status: res.statusCode, headers: res.headers, body: json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

function assert(name, condition, details) {
  if (condition) {
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } else {
    console.log(`  ❌ FAIL: ${name}`);
    if (details) console.log(`         Details: ${JSON.stringify(details)}`);
    failed++;
  }
}

async function runTests() {
  console.log('\n============================================================');
  console.log(' API Test Suite — Monolithic Stateful Web Application');
  console.log('============================================================\n');

  const testUser = 'testuser_' + Date.now();

  // ── TEST 1: Register new user ────────────────────────────
  console.log('TEST 1: Register new user');
  const t1 = await request('POST', '/server.js?action=register', {
    username: testUser,
    nama    : 'Hammam Muhammad Yazid',
    password: 'password123',
  });
  assert('Status 201', t1.status === 201, t1);
  assert('success=true', t1.body.success === true, t1.body);
  console.log(`  Response: ${JSON.stringify(t1.body)}\n`);

  // ── TEST 2: Register duplicate username ──────────────────
  console.log('TEST 2: Register duplicate username (expect 409)');
  const t2 = await request('POST', '/server.js?action=register', {
    username: testUser,
    nama    : 'Other Name',
    password: 'abc123456',
  });
  assert('Status 409', t2.status === 409, t2);
  assert('success=false', t2.body.success === false, t2.body);
  console.log(`  Response: ${JSON.stringify(t2.body)}\n`);

  // ── TEST 3: Login with correct credentials ───────────────
  console.log('TEST 3: Login correct credentials (expect 200 + Set-Cookie)');
  const t3 = await request('POST', '/server.js?action=login', {
    username: testUser,
    password: 'password123',
  });
  assert('Status 200', t3.status === 200, t3);
  assert('success=true', t3.body.success === true, t3.body);
  assert('Set-Cookie header present', !!t3.headers['set-cookie'], t3.headers);
  const cookieHeader = (t3.headers['set-cookie'] || [])[0] || '';
  assert('session_id in cookie', cookieHeader.includes('session_id='), cookieHeader);
  assert('HttpOnly flag', cookieHeader.toLowerCase().includes('httponly'), cookieHeader);
  console.log(`  Response: ${JSON.stringify(t3.body)}`);
  console.log(`  Cookie: ${cookieHeader}\n`);

  // ── TEST 4: Login with wrong password ───────────────────
  console.log('TEST 4: Login wrong password (expect 401)');
  const savedCookie = sessionCookie;
  sessionCookie = ''; // clear so this request has no cookie
  const t4 = await request('POST', '/server.js?action=login', {
    username: testUser,
    password: 'wrongpassword',
  });
  sessionCookie = savedCookie; // restore
  assert('Status 401', t4.status === 401, t4);
  assert('success=false', t4.body.success === false, t4.body);
  console.log(`  Response: ${JSON.stringify(t4.body)}\n`);

  // ── TEST 5: Submit poem without session ──────────────────
  console.log('TEST 5: Submit poem without valid session (expect 401)');
  const cookieBackup = sessionCookie;
  sessionCookie = '';
  const t5 = await request('POST', '/server.js?action=submit_puisi', {
    judul   : 'Senja',
    isi     : 'Langit mulai berubah warna...',
    kategori: 'Alam',
    keyword : 'senja, langit, sore',
  });
  sessionCookie = cookieBackup;
  assert('Status 401', t5.status === 401, t5);
  assert('success=false', t5.body.success === false, t5.body);
  console.log(`  Response: ${JSON.stringify(t5.body)}\n`);

  // ── TEST 6: List poems without session ──────────────────
  console.log('TEST 6: List poems without valid session (expect 401)');
  const cookieBackup2 = sessionCookie;
  sessionCookie = '';
  const t6 = await request('GET', '/server.js?action=daftar_puisi', null);
  sessionCookie = cookieBackup2;
  assert('Status 401', t6.status === 401, t6);
  assert('success=false', t6.body.success === false, t6.body);
  console.log(`  Response: ${JSON.stringify(t6.body)}\n`);

  // ── TEST 7: Submit poem after login ─────────────────────
  console.log('TEST 7: Submit poem after login (expect 201)');
  const t7 = await request('POST', '/server.js?action=submit_puisi', {
    judul   : 'Senja di Pantai',
    isi     : 'Langit mulai berubah warna\nOranye dan merah berpadu\nSenja datang menyapa',
    kategori: 'Alam',
    keyword : 'senja, pantai, langit, sore',
  });
  assert('Status 201', t7.status === 201, t7);
  assert('success=true', t7.body.success === true, t7.body);
  console.log(`  Response: ${JSON.stringify(t7.body)}\n`);

  // Submit a second poem
  await request('POST', '/server.js?action=submit_puisi', {
    judul   : 'Rindu',
    isi     : 'Rindu memeluk jiwa\nSeperti ombak yang tak henti',
    kategori: 'Perasaan',
    keyword : 'rindu, jiwa, ombak',
  });

  // ── TEST 8: List poems after login ──────────────────────
  console.log('TEST 8: List poems after login (expect 200 with user\'s poems only)');
  const t8 = await request('GET', '/server.js?action=daftar_puisi', null);
  assert('Status 200', t8.status === 200, t8);
  assert('success=true', t8.body.success === true, t8.body);
  assert('data is array', Array.isArray(t8.body.data), t8.body);
  assert('2 poems returned', t8.body.data.length === 2, t8.body.data);
  assert('tgl_submit present', !!t8.body.data[0]?.tgl_submit, t8.body.data[0]);
  assert('judul present', !!t8.body.data[0]?.judul, t8.body.data[0]);
  assert('kategori present', !!t8.body.data[0]?.kategori, t8.body.data[0]);
  console.log(`  Response: ${JSON.stringify(t8.body)}\n`);

  // ── TEST 9: Logout ───────────────────────────────────────
  console.log('TEST 9: Logout (expect 200)');
  const t9 = await request('POST', '/server.js?action=logout', {});
  assert('Status 200', t9.status === 200, t9);
  assert('success=true', t9.body.success === true, t9.body);
  const expireCookie = (t9.headers['set-cookie'] || [])[0] || '';
  assert('Cookie expired (Max-Age=0)', expireCookie.includes('Max-Age=0'), expireCookie);
  console.log(`  Response: ${JSON.stringify(t9.body)}`);
  console.log(`  Cookie: ${expireCookie}\n`);

  // ── TEST 10: Protected endpoints after logout ────────────
  console.log('TEST 10: Protected endpoints after logout (expect 401)');
  const t10a = await request('POST', '/server.js?action=submit_puisi', {
    judul: 'Should fail', isi: '...', kategori: 'X', keyword: 'x',
  });
  assert('submit_puisi → 401 after logout', t10a.status === 401, t10a);
  const t10b = await request('GET', '/server.js?action=daftar_puisi', null);
  assert('daftar_puisi → 401 after logout', t10b.status === 401, t10b);
  console.log(`  Submit response: ${JSON.stringify(t10a.body)}`);
  console.log(`  List response: ${JSON.stringify(t10b.body)}\n`);

  // ── SUMMARY ─────────────────────────────────────────────
  console.log('============================================================');
  console.log(` Results: ${passed} passed, ${failed} failed`);
  console.log('============================================================\n');

  if (failed > 0) process.exit(1);
}

runTests().catch(err => {
  console.error('Test runner error:', err.message);
  process.exit(1);
});
