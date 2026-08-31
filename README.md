# Monolithic Stateful Web Application

**Mata Kuliah:** PACS262521 — Pengembangan Perangkat Lunak Scalable  
**Arsitektur:** Monolith Stateful (Node.js + MySQL + In-Memory RAM Session + Vanilla Frontend)

---

## 📌 Deskripsi Proyek

Aplikasi web monolith stateful ini dibangun sebagai baseline untuk memahami mekanisme **state management di sisi server (server-side local session)**, penggunaan **HttpOnly cookie**, serta batasan dan tantangan *horizontal scaling* pada sistem terdistribusi.

---

## 🏗️ Arsitektur Aplikasi

```text
Browser (Client)
   │
   │  Cookie: session_id=<random-64-hex> (HttpOnly, SameSite=Strict)
   ▼
server.js (Node.js Server — tanpa framework / Express)
   │
   ├── Routing Tunggal: /server.js?action=...
   │     ├── action=register      (POST)
   │     ├── action=login         (POST)
   │     ├── action=logout        (POST)
   │     ├── action=submit_puisi  (POST)
   │     └── action=daftar_puisi  (GET)
   │
   ├── Pengelolaan Sesi: RAM Local Store (Map)
   │     └── session_id ──► { userId, username }
   │
   └── Database: MySQL (mysql2 driver, parameterized queries)
         ├── Tabel users  (id, username, password, nama, no_id)
         └── Tabel puisi  (id, user_id, judul, tgl_submit, isi, kategori, keyword)
```

> **⚠️ Catatan Penting Arsitektur Stateful:**  
> Sesi disimpan secara lokal di dalam memori RAM proses Node.js (`sessions = new Map()`). Apabila proses Node.js di-restart, seluruh sesi pengguna akan terhapus secara otomatis dan pengguna harus login kembali. Perilaku ini **disengaja** sesuai dengan spesifikasi tugas PACS262521.

---

## 🛠️ Stack Teknologi

- **Backend:** Node.js (Standard HTTP & Crypto Module, tanpa framework Express/NestJS/Fastify)
- **Database:** MySQL (Driver: `mysql2`)
- **Keamanan Password:** PBKDF2 dengan SHA-512 (100.000 iterasi, salt 32 bytes)
- **Frontend:** HTML5, CSS3 Vanilla, JavaScript ES6 (Fetch API)

---

## 📋 Prasyarat Sistem

1. **Node.js:** v18.0.0 atau lebih baru
2. **MySQL:** Server MySQL / MariaDB lokal berjalan pada port 3306 atau 3307

---

## 🚀 Panduan Setup & Jalankan Lokal

### 1. Clone & Buka Repositori

```bash
git clone <repository-url>
cd monolithstateful
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Konfigurasi Environment Variable

Buat file `.env` berdasarkan template `.env.example`:

```bash
cp .env.example .env
```

Sesuaikan nilai variabel pada `.env`:

```env
DB_HOST=localhost
DB_PORT=3306        # Atau 3307 jika menggunakan XAMPP MariaDB
DB_USER=root
DB_PASSWORD=
DB_NAME=poetry_db

PORT=8080
```

### 4. Setup Database MySQL

Eksekusi file `database/schema.sql` pada server MySQL Anda:

```bash
mysql -u root -p < database/schema.sql
```

*Atau via PowerShell:*

```powershell
Get-Content database/schema.sql | mysql -u root -P 3306
```

### 5. Jalankan Aplikasi

```bash
# Mode Production / Standar
npm start

# Mode Development dengan auto-reload
npm run dev
```

Aplikasi web dapat diakses melalui browser di: `http://localhost:8080`

---

## 🧪 Pengujian & Testing

Jalankan test suite otomatis untuk memverifikasi seluruh fungsi backend dan arsitektur:

```bash
# Pengujian Backend API Integration Test (29 assertions)
npm test

# Pengujian Komprehensif Seluruh Kriteria (48 assertions)
node test_all.js
```

---

## 📚 Referensi Action Endpoint API

Seluruh aksi backend diproses melalui path tunggal `/server.js?action=...`

| Method | Action Endpoint | Auth Required | Parameter Body / Query | Respon Sukses |
|--------|-----------------|---------------|------------------------|---------------|
| `POST` | `/server.js?action=register` | Tidak | `{ username, nama, password }` | `201 Created` |
| `POST` | `/server.js?action=login` | Tidak | `{ username, password }` | `200 OK` + `Set-Cookie` |
| `POST` | `/server.js?action=logout` | Tidak | `-` | `200 OK` + Cookie Expired |
| `POST` | `/server.js?action=submit_puisi` | **Ya** | `{ judul, isi, kategori, keyword }` | `201 Created` |
| `GET`  | `/server.js?action=daftar_puisi` | **Ya** | `-` | `200 OK` (Array Puisi User) |

---

## ☁️ Kesiapan Deploy AWS EC2 (Tahap Selanjutnya)

Proyek ini telah dikonfigurasi agar **siap di-deploy ke AWS EC2 (Ubuntu Server)** pada tahap berikutnya:

1. **Variabel Lingkungan:** `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, dan `PORT` diambil dari environment variable via `dotenv`.
2. **Tanpa Hardcoded Secrets:** File `.env` masuk dalam `.gitignore` sehingga aman untuk dipush ke GitHub.
3. **Single Service Deployment:** Server Node.js menangani API backend sekaligus serving file statis frontend ([public/](file:///c:/Kuliah/Project/monolithstateful/public/)).
