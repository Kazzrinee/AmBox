# AmBox

AmBox adalah game open-world 3D berbasis browser dengan mode lokal dan multiplayer online.

**Frontend:** [ambox.releain.workers.dev](https://ambox.releain.workers.dev)  
**Backend API:** [ambox-production.up.railway.app](https://ambox-production.up.railway.app/health)

## Fitur
- Dunia 3D prosedural dengan beberapa lingkungan.
- Karakter, kendaraan, dan kamera FPS dengan preset Bodycam-inspired.
- Mode Free Roam, Storyline, Sandbox, dan Explorer (checkpoint penjelajahan).
- Dunia multiplayer dan daftar room.
- Profil pemain dan penyimpanan progres.
- Menu modular: Play, Mode, Karakter, Garasi, Map & Dunia, Aktivitas, Server, Profil, dan Progres.
- Antarmuka responsif untuk desktop dan perangkat sentuh.
- Pengaturan grafis, kamera, sensitivitas, audio, dan crosshair yang tersimpan otomatis.
- Preset kamera Bodycam-inspired untuk nuansa FPS yang lebih imersif.

## Pengaturan
Pengaturan tersedia dari menu utama atau tombol Settings saat bermain. Pilihan kualitas grafis, gaya kamera, FOV, sensitivitas, gerakan kamera, crosshair, dan volume disimpan di perangkat.

## Kontrol
- `WASD` — bergerak.
- `Mouse` — mengatur kamera.
- `Space` — melompat.
- `F` — interaksi kendaraan.
- `W/S` dan `A/D` — kendali kendaraan.

## Panduan menu dan mode

Lihat [Panduan Menu, Mode, dan Progres](docs/AMBOX_MENU_MODES_GUIDE.md) untuk alur pilihan mode, sinkronisasi dunia, aktivitas, penyimpanan progres, dan referensi teknis.

## Development lokal
Backend:
```bash
cd server
npm install
PORT=8080 npm start
```

Frontend dapat disajikan melalui server static dari folder `public`. Untuk multiplayer, set backend URL melalui browser storage key `ambox_backend` atau gunakan URL produksi bawaan.

## Railway production
- Root directory: `/server`
- Port: `8080`
- Persistent data directory: `/data`
- Environment variables: `PORT=8080`, `AMBOX_DATA_DIR=/data`, `FRONTEND_URL=https://ambox.releain.workers.dev`, `FRONTEND_ORIGINS=https://ambox.releain.workers.dev`.

Endpoint pemeriksaan:
- `GET /health`
- `GET /health/ready`

## Cloudflare Workers
Static frontend assets are served from `public/` using Wrangler. The production Worker name is `ambox`; its canonical URL is listed above.


## AmBox 2.0 roadmap

Product direction is **Hybrid** (open-world + FPS + driving), with all systems developed in phases for **desktop and mobile**. See [docs/AMBOX_2_ROADMAP.md](docs/AMBOX_2_ROADMAP.md) for the audited baseline, delivery phases, acceptance criteria and technical guardrails. Repository validation runs through GitHub Actions.
