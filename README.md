# AmBox

AmBox adalah game open-world 3D berbasis browser dengan mode lokal dan multiplayer online.

**Frontend:** [ambox.releain.workers.dev](https://ambox.releain.workers.dev)  
**Backend API:** [ambox-production.up.railway.app](https://ambox-production.up.railway.app/health)

## Fitur
- Dunia 3D prosedural dengan beberapa lingkungan.
- Karakter, kendaraan, dan sistem preview 3D.
- Mode Free, Storyline, dan Sandbox.
- Dunia multiplayer dan daftar room.
- Profil pemain dan penyimpanan progres.
- Antarmuka responsif untuk desktop dan perangkat sentuh.

## Kontrol
- `WASD` — bergerak.
- `Mouse` — mengatur kamera.
- `Space` — melompat.
- `F` — interaksi kendaraan.
- `W/S` dan `A/D` — kendali kendaraan.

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
