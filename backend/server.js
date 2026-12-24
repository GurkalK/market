// Market Sepeti backend: marketfiyati API'sine giden tüm istekler burada.
// Ek paket gerekmez (Node 18+).
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const API = process.env.API_BASE_URL || 'https://api.marketfiyati.org.tr/api/v2';
const WWW = path.join(__dirname, '../frontend/www');

async function upstream(yol, veri) {
  const r = await fetch(`${API}/${yol}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(veri),
    signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

const hata400 = m => Object.assign(new Error(m), { kod: 400 });

function konum(b) {
  const { latitude, longitude, distance } = b;
  if (![latitude, longitude, distance].every(Number.isFinite)) throw hata400('Konum geçersiz');
  return { latitude, longitude, distance: Math.min(Math.max(distance, 1), 10) };
}

const YOLLAR = {
  '/api/marketler': b => upstream('nearest', konum(b)),

  '/api/ara': async b => {
    const kelime = String(b.kelime || '').trim().slice(0, 100);
    if (!kelime || !Array.isArray(b.depolar)) throw hata400('Arama bilgisi eksik');
    const k = konum(b);
    const al = pages => upstream('search', { keywords: kelime, pages, size: 50, ...k, depots: b.depolar });
    const dene = pages => al(pages).catch(() => al(pages)); // hata olursa bir kez daha dene

    // Sonuç bitene kadar tüm sayfaları çek (4'erli gruplar halinde).
    const urunler = new Map();
    const ekle = liste => {
      const once = urunler.size;
      liste.forEach(u => urunler.set(u.id || u.title, u));
      return urunler.size > once;
    };
    const ilk = (await dene(0)).content || [];
    ekle(ilk);
    let devam = ilk.length === 50;
    const bitis = Date.now() + 60000; // telefon 90 sn sonra vazgeçiyor
    for (let s = 1; devam && Date.now() < bitis; s += 4) {
      const grup = await Promise.allSettled([s, s + 1, s + 2, s + 3].map(dene));
      for (const g of grup) {
        const liste = g.status === 'fulfilled' ? g.value.content || [] : [];
        // eksik, boş, hatalı veya hep tekrar eden sayfa: son sayfa
        if (!ekle(liste) || liste.length < 50) devam = false;
      }
    }
    const content = [...urunler.values()];
    console.log(`"${kelime}": ${content.length} ürün`);
    return { content };
  }
};

function govde(req) {
  return new Promise((ok, hata) => {
    let s = '';
    req.setEncoding('utf8');
    req.on('data', d => { s += d; if (s.length > 100000) req.destroy(); });
    req.on('end', () => { try { ok(JSON.parse(s) || {}); } catch (e) { hata(hata400('Geçersiz JSON')); } });
    req.on('error', hata);
  });
}

function yanit(res, kod, veri) {
  res.writeHead(kod, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(veri));
}

// Bilgisayarda tarayıcıdan test için frontend dosyalarını da sunar
function dosya(req, res) {
  const url = req.url.split('?')[0];
  const tam = path.join(WWW, url === '/' ? 'market.html' : url);
  if (!tam.startsWith(WWW + path.sep)) return yanit(res, 404, { hata: 'Bulunamadı' });
  fs.readFile(tam, (e, icerik) => {
    if (e) return yanit(res, 404, { hata: 'Bulunamadı' });
    res.writeHead(200, { 'Content-Type': tam.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8' });
    res.end(icerik);
  });
}

http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method === 'GET') return dosya(req, res);

  const islem = req.method === 'POST' && Object.hasOwn(YOLLAR, req.url) && YOLLAR[req.url];
  if (!islem) return yanit(res, 404, { hata: 'Bulunamadı' });
  try {
    yanit(res, 200, await islem(await govde(req)));
  } catch (e) {
    console.error(req.url, e.message);
    yanit(res, e.kod || 502, { hata: e.message });
  }
}).listen(PORT, () => console.log(`Sunucu hazır: http://localhost:${PORT}`));
