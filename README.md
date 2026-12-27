Ambox

Open-world 3D multiplayer game di browser.
Link : ambox.releain.workers.dev 

## Fitur
- Dunia 3D prosedural (tanah, jalan grid, gedung, pohon)
- Karakter low-poly + 15 NPC pejalan kaki
- 6 kendaraan dengan fisika arcade
- Sistem misi (4 misi berantai termasuk buru NPC)
- Sistem wanted 1-5 bintang + polisi AI
- Tembak-menembak (pistol, klik mouse)
- Minimap real-time
- Mode lokal + online multiplayer (Socket.IO)
- Sound effect shooting sederhana

## Kontrol
- `WASD` — gerak
- `Mouse` — rotasi kamera (klik untuk lock)
- `Klik kiri` — tembak
- `Space` — lompat
- `F` — masuk/keluar kendaraan
- `W/S` di mobil — gas/rem
- `A/D` di mobil — setir
- `R` — tambah wanted level (testing)

## Dev Lokal
```bash
# Terminal 1 - backend
cd server && npm install && npm start

# Terminal 2 - frontend
cd public && npx serve
