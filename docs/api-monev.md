# Referensi API Monev MagangHub Kemnaker

Base URL API: `https://monev-api.maganghub.kemnaker.go.id/api/v1`  
Origin Aplikasi: `https://monev.maganghub.kemnaker.go.id`  
SSO Provider: `https://account.kemnaker.go.id`

---

## 1. Autentikasi OAuth2 & Rotasi Token

- **Build ID Header**: Setiap request mengirim `X-Frontend-Build-ID` yang diambil dari `GET https://monev.maganghub.kemnaker.go.id/version.json` (`{"build_id": "..."}`).
- **Mulai OAuth2**: `GET /api/v1/auth/login` mengembalikan URL redirect `https://account.kemnaker.go.id/auth?...` dan cookie `monev_oauth_state` (`HttpOnly`, `Max-Age=600`).
- **Tukar Authorization Code**: `GET /api/v1/auth/login/callback?code=...&state=...` (dengan cookie `monev_oauth_state`) mengembalikan JSON `{ "access_token": "<RS512_JWT>" }` serta `Set-Cookie: monev_refresh_token=<RS512_JWT>; Max-Age=2592000; HttpOnly`.
- **Quirk JWT**: Payload JWT Kemnaker tidak memiliki klaim `exp`/`iat`, melainkan `"ttl": 21600` (6 jam) untuk `access_token` dan `"ttl": 2592000` (30 hari) untuk `refresh_token`.
- **Single-Use Rolling Refresh**:
  - `POST /api/v1/auth/refresh` (kirim `Cookie: monev_refresh_token=...`, tanpa header `Authorization`) menerbitkan `access_token` baru **sekaligus** merotasi `Set-Cookie: monev_refresh_token` baru dan menghanguskan refresh token sebelumnya.
  - Apabila `access_token` kedaluwarsa, endpoint terproteksi mengembalikan HTTP `401` dengan header `X-Authentication-Required: true`.

---

## 2. Endpoint `GET` (Read-Only)

| Endpoint | Query Params | Kegunaan |
| :--- | :--- | :--- |
| `/users/me/home` | — | Cek cepat `date`, `active_internship`, `is_holiday`, `is_scheduled_off_day`, dan `has_attendance`. |
| `/users/me` | — | Mengambil `participant_id` (`data.id`), `off_days`, nama instansi, dan koordinat lokasi magang. |
| `/surveys` | — | Mengecek apakah ada survei akhir program dengan `blocks_attendance === true`. |
| `/daily-logs` | `participant_id`, `date=YYYY-MM-01`, `limit=100` | Mengambil riwayat logbook bulanan (`activity_log`, `lesson_learned`, `obstacles`, `state`). |
| `/attendances` | `participant_id`, `start_date`, `end_date`, `limit` | Mengambil daftar status kehadiran (`PRESENT`, `ON_LEAVE`, `ABSENT`, `DAYOFF`). |

---

## 3. Endpoint `POST` (Submit Kehadiran)

### A. Hadir (`PRESENT`) — `POST /api/v1/attendances/with-daily-log`
- **Content-Type**: `application/json`
- **Payload**:
  ```json
  {
    "date": "YYYY-MM-DD",
    "status": "PRESENT",
    "activity_log": "100..5000 karakter",
    "lesson_learned": "100..5000 karakter",
    "obstacles": "100..5000 karakter",
    "latitude": -6.579,
    "longitude": 106.807
  }
  ```
- **Catatan**: Checkbox pernyataan di UI tidak dikirim ke backend (hanya validasi sisi klien).

### B. Tidak Hadir Dengan Keterangan (`ON_LEAVE`) — `POST /api/v1/attendances`
- **Content-Type**: `application/json`
- **Payload**:
  ```json
  {
    "status": "ON_LEAVE",
    "leave_reason": "100..5000 karakter",
    "date": "YYYY-MM-DD",
    "participant_id": "<uuid>"
  }
  ```
- **Catatan**: Tidak ada upload file (`multipart/form-data`); izin maupun sakit sama-sama menggunakan `status: "ON_LEAVE"`.
