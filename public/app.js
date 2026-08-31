/**
 * public/app.js
 * ============================================================
 * PACS262521 — Pengembangan Perangkat Lunak Scalable
 * Monolithic Stateful Web Application — Frontend Logic
 *
 * Requirements:
 *   - Vanilla JS + Fetch API
 *   - No client-side session storage (no localStorage/sessionStorage)
 *   - HttpOnly cookie handled automatically by browser
 *   - Single-path actions (/server.js?action=...)
 * ============================================================
 */

'use strict';

document.addEventListener('DOMContentLoaded', () => {
  // ── DOM ELEMENTS ──────────────────────────────────────────
  const authSection     = document.getElementById('auth-section');
  const appSection      = document.getElementById('app-section');
  const userNav         = document.getElementById('user-nav');
  const usernameDisplay = document.getElementById('username-display');
  const logoutBtn       = document.getElementById('logout-btn');

  const tabLoginBtn     = document.getElementById('tab-login-btn');
  const tabRegisterBtn  = document.getElementById('tab-register-btn');
  const loginForm       = document.getElementById('login-form');
  const registerForm    = document.getElementById('register-form');

  const puisiForm       = document.getElementById('puisi-form');
  const submitPuisiBtn  = document.getElementById('submit-puisi-btn');
  const refreshPuisiBtn = document.getElementById('refresh-puisi-btn');
  const puisiListContainer = document.getElementById('puisi-list-container');

  const alertBox        = document.getElementById('alert-box');
  const alertMessage    = document.getElementById('alert-message');
  const alertClose      = document.getElementById('alert-close');

  // Active user state in memory (UI display only, NOT auth source of truth)
  let activeUsername = '';

  // ── ALERT HELPER ──────────────────────────────────────────
  function showAlert(message, type = 'danger') {
    alertMessage.textContent = message;
    alertBox.className = `alert alert-${type}`;
    alertBox.classList.remove('hidden');
  }

  function hideAlert() {
    alertBox.classList.add('hidden');
    alertMessage.textContent = '';
  }

  alertClose.addEventListener('click', hideAlert);

  // ── UI STATE SWITCHER ─────────────────────────────────────
  function setAuthenticatedState(isAuthenticated, username = '') {
    hideAlert();
    if (isAuthenticated) {
      authSection.classList.add('hidden');
      appSection.classList.remove('hidden');
      userNav.classList.remove('hidden');
      if (username) {
        activeUsername = username;
        usernameDisplay.textContent = username;
      }
    } else {
      activeUsername = '';
      appSection.classList.add('hidden');
      authSection.classList.remove('hidden');
      userNav.classList.add('hidden');
    }
  }

  // ── TAB SWITCHER (Login / Register) ───────────────────────
  tabLoginBtn.addEventListener('click', () => {
    tabLoginBtn.classList.add('active');
    tabRegisterBtn.classList.remove('active');
    loginForm.classList.remove('hidden');
    registerForm.classList.add('hidden');
    hideAlert();
  });

  tabRegisterBtn.addEventListener('click', () => {
    tabRegisterBtn.classList.add('active');
    tabLoginBtn.classList.remove('active');
    registerForm.classList.remove('hidden');
    loginForm.classList.add('hidden');
    hideAlert();
  });

  // ── API HELPER ────────────────────────────────────────────
  async function apiFetch(action, options = {}) {
    const url = `/server.js?action=${action}`;
    const defaultHeaders = { 'Content-Type': 'application/json' };

    const config = {
      ...options,
      headers: {
        ...defaultHeaders,
        ...(options.headers || {}),
      },
    };

    try {
      const response = await fetch(url, config);
      const data     = await response.json();

      // If protected endpoint returns 401, revert to unauthenticated state
      if (response.status === 401 && action !== 'login') {
        setAuthenticatedState(false);
      }

      return { status: response.status, ok: response.ok, data };
    } catch (err) {
      console.error(`[API Error - ${action}]:`, err);
      return {
        status: 500,
        ok: false,
        data: { success: false, message: 'Gagal terhubung ke server. Periksa koneksi jaringan.' },
      };
    }
  }

  // ── 1. LOGIN HANDLER ──────────────────────────────────────
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();

    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;

    if (!username || !password) {
      showAlert('Username dan password wajib diisi.');
      return;
    }

    const { status, data } = await apiFetch('login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });

    if (status === 200 && data.success) {
      loginForm.reset();
      showAlert('Login berhasil!', 'success');
      setAuthenticatedState(true, data.username || username);
      await loadPuisiList();
    } else {
      showAlert(data.message || 'Login gagal. Periksa username & password.');
    }
  });

  // ── 2. REGISTER HANDLER ───────────────────────────────────
  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();

    const username = document.getElementById('reg-username').value.trim();
    const nama     = document.getElementById('reg-nama').value.trim();
    const password = document.getElementById('reg-password').value;

    if (!username || !nama || !password) {
      showAlert('Semua field registrasi wajib diisi.');
      return;
    }

    if (password.length < 6) {
      showAlert('Password minimal 6 karakter.');
      return;
    }

    const { status, data } = await apiFetch('register', {
      method: 'POST',
      body: JSON.stringify({ username, nama, password }),
    });

    if (status === 201 && data.success) {
      registerForm.reset();
      showAlert('Registrasi berhasil! Silakan login.', 'success');
      tabLoginBtn.click(); // Switch to login form
    } else {
      showAlert(data.message || 'Registrasi gagal.');
    }
  });

  // ── 3. SUBMIT PUISI HANDLER ───────────────────────────────
  puisiForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();

    const judul    = document.getElementById('puisi-judul').value.trim();
    const kategori = document.getElementById('puisi-kategori').value.trim();
    const keyword  = document.getElementById('puisi-keyword').value.trim();
    const isi      = document.getElementById('puisi-isi').value.trim();

    if (!judul || !kategori || !keyword || !isi) {
      showAlert('Semua field puisi wajib diisi.');
      return;
    }

    submitPuisiBtn.disabled = true;
    submitPuisiBtn.textContent = 'Menyimpan...';

    const { status, data } = await apiFetch('submit_puisi', {
      method: 'POST',
      body: JSON.stringify({ judul, kategori, keyword, isi }),
    });

    submitPuisiBtn.disabled = false;
    submitPuisiBtn.textContent = 'Simpan & Kirim Puisi';

    if (status === 201 && data.success) {
      puisiForm.reset();
      showAlert('Puisi berhasil disimpan!', 'success');
      await loadPuisiList();
    } else {
      showAlert(data.message || 'Gagal menyimpan puisi.');
    }
  });

  // ── 4. LOAD PUISI LIST ────────────────────────────────────
  async function loadPuisiList() {
    puisiListContainer.innerHTML = '<p class="text-muted">Memuat data puisi...</p>';

    const { status, data } = await apiFetch('daftar_puisi', { method: 'GET' });

    if (status === 200 && data.success) {
      if (data.username && !activeUsername) {
        usernameDisplay.textContent = data.username;
      }
      renderPuisiList(data.data || []);
    } else if (status === 401) {
      setAuthenticatedState(false);
    } else {
      puisiListContainer.innerHTML = `<p class="alert alert-danger">${escapeHtml(data.message || 'Gagal memuat puisi.')}</p>`;
    }
  }

  refreshPuisiBtn.addEventListener('click', loadPuisiList);

  // ── RENDER PUISI TABLE & CONTENT EXPAND ───────────────────
  function renderPuisiList(puisiArray) {
    if (!puisiArray || puisiArray.length === 0) {
      puisiListContainer.innerHTML = `
        <div class="empty-state">
          <p>Belum ada puisi.</p>
          <span class="text-muted">Gunakan form di samping untuk membuat puisi pertama Anda!</span>
        </div>
      `;
      return;
    }

    let html = `
      <table class="poem-table">
        <thead>
          <tr>
            <th>Tanggal Submit</th>
            <th>Judul</th>
            <th>Kategori</th>
            <th>Keyword</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
    `;

    puisiArray.forEach((p) => {
      html += `
        <tr>
          <td><span class="text-muted">${escapeHtml(p.tgl_submit)}</span></td>
          <td><strong>${escapeHtml(p.judul)}</strong></td>
          <td><span class="tag tag-kategori">${escapeHtml(p.kategori)}</span></td>
          <td><span class="tag">${escapeHtml(p.keyword)}</span></td>
          <td>
            <button class="btn btn-outline btn-sm toggle-poem-btn" data-id="${p.id}">
              Lihat Isi
            </button>
          </td>
        </tr>
        <tr id="poem-content-row-${p.id}" class="hidden">
          <td colspan="5">
            <div class="poem-content-box">${escapeHtml(p.isi || '(Tidak ada isi)')}</div>
          </td>
        </tr>
      `;
    });

    html += '</tbody></table>';
    puisiListContainer.innerHTML = html;

    // Attach toggle listeners for expand/collapse poem text
    document.querySelectorAll('.toggle-poem-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const id = e.target.getAttribute('data-id');
        const row = document.getElementById(`poem-content-row-${id}`);
        if (row) {
          const isHidden = row.classList.toggle('hidden');
          e.target.textContent = isHidden ? 'Lihat Isi' : 'Tutup Isi';
        }
      });
    });
  }

  // ── 5. LOGOUT HANDLER ─────────────────────────────────────
  logoutBtn.addEventListener('click', async () => {
    hideAlert();
    const { status, data } = await apiFetch('logout', { method: 'POST' });

    if (status === 200 && data.success) {
      setAuthenticatedState(false);
      showAlert('Anda telah keluar (logout).', 'success');
    } else {
      showAlert(data.message || 'Gagal logout.');
    }
  });

  // ── UTILITY: HTML ESCAPE ──────────────────────────────────
  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // ── INITIAL PAGE LOAD CHECK ───────────────────────────────
  // Attempt to load poem list on startup. If session is valid, shows App UI immediately.
  async function init() {
    const { status, data } = await apiFetch('daftar_puisi', { method: 'GET' });
    if (status === 200 && data.success) {
      setAuthenticatedState(true, data.username || 'User');
      renderPuisiList(data.data || []);
    } else {
      setAuthenticatedState(false);
    }
  }

  init();
});
