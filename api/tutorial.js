import crypto from 'node:crypto';
import { put, list, del } from '@vercel/blob';

const DATA_PREFIX = 'tutorial/data-';
const MAX_STEPS = 50;

const DEFAULT_STEPS = [
  {
    id: '1',
    num: 1,
    title: 'Download file APK',
    desc: 'Tekan tombol Download APK di halaman utama, lalu tunggu hingga file selesai diunduh.',
    image: ''
  },
  {
    id: '2',
    num: 2,
    title: 'Buka file yang diunduh',
    desc: 'Buka notifikasi atau aplikasi File Manager, lalu ketuk file Jester-Project-v42.0.5.apk.',
    image: ''
  },
  {
    id: '3',
    num: 3,
    title: 'Izinkan instalasi',
    desc: 'Jika muncul peringatan, aktifkan "Install from unknown sources" / "Izinkan dari sumber ini".',
    image: ''
  },
  {
    id: '4',
    num: 4,
    title: 'Instal dan buka',
    desc: 'Tekan Install, tunggu proses selesai, lalu buka aplikasi Jester Project dari layar utama.',
    image: ''
  }
];

function isPasswordValid(input, expected) {
  if (typeof input !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function isValidImageUrl(src) {
  if (typeof src !== 'string') return false;
  const t = src.trim();
  if (!t) return true;
  if (/^data:/i.test(t) || /^javascript:/i.test(t) || t.startsWith('//')) return false;
  if (/^https?:\/\//i.test(t)) return true;
  if (/^(\/|\.\/|\.\.\/)/.test(t)) return true;
  return !t.includes(':');
}

function isManagedBlobImage(url) {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      u.hostname.endsWith('.blob.vercel-storage.com') &&
      u.pathname.startsWith('/tutorial/img-')
    );
  } catch {
    return false;
  }
}

async function loadLatestData() {
  const { blobs } = await list({ prefix: DATA_PREFIX });
  if (!blobs || !blobs.length) {
    return { steps: DEFAULT_STEPS, updatedAt: null, isDefault: true, blobs: [] };
  }

  const sorted = [...blobs].sort(
    (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
  );
  const latest = sorted[0];

  const resp = await fetch(latest.url, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`Gagal membaca data tutorial (${resp.status}).`);
  }

  const data = await resp.json();
  const steps = Array.isArray(data?.steps) ? data.steps : DEFAULT_STEPS;
  return {
    steps,
    updatedAt: data?.updatedAt || latest.uploadedAt || null,
    isDefault: false,
    blobs: sorted
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(500).json({ error: 'Vercel Blob belum terhubung (BLOB_READ_WRITE_TOKEN kosong).' });
  }

  if (req.method === 'GET') {
    try {
      const result = await loadLatestData();
      return res.status(200).json({
        steps: result.steps,
        updatedAt: result.updatedAt,
        isDefault: result.isDefault
      });
    } catch (err) {
      return res.status(500).json({ error: err?.message || 'Gagal memuat tutorial.' });
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method tidak diizinkan.' });
  }

  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) {
    return res.status(500).json({ error: 'ADMIN_PASSWORD belum diatur di Environment Variables Vercel.' });
  }

  const providedPassword = req.headers['x-admin-password'];
  if (!isPasswordValid(providedPassword, adminPassword)) {
    return res.status(401).json({ error: 'Password admin salah.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: 'Format JSON tidak valid.' });
    }
  }
  if (!body || typeof body !== 'object') {
    return res.status(400).json({ error: 'Data request kosong.' });
  }

  if (body.action === 'verify') {
    return res.status(200).json({ ok: true });
  }

  if (!Array.isArray(body.steps)) {
    return res.status(400).json({ error: 'Field steps harus berupa array.' });
  }
  if (body.steps.length > MAX_STEPS) {
    return res.status(400).json({ error: `Maksimal ${MAX_STEPS} langkah tutorial.` });
  }

  const sanitizedSteps = [];
  for (let i = 0; i < body.steps.length; i++) {
    const raw = body.steps[i] || {};
    const title = String(raw.title ?? '').trim().slice(0, 100);
    const desc = String(raw.desc ?? raw.description ?? '').trim().slice(0, 400);
    const image = String(raw.image ?? raw.image_url ?? '').trim();

    if (!title || !desc) {
      return res.status(400).json({ error: `Judul dan deskripsi pada langkah ke-${i + 1} wajib diisi.` });
    }
    if (!isValidImageUrl(image)) {
      return res.status(400).json({ error: `URL gambar pada langkah "${title}" tidak valid (unggah foto dulu lewat /api/upload).` });
    }

    sanitizedSteps.push({
      id: String(raw.id || `${Date.now()}-${i}`).slice(0, 40),
      num: Math.max(1, parseInt(raw.num, 10) || (i + 1)),
      title,
      desc,
      image
    });
  }

  sanitizedSteps.sort((a, b) => a.num - b.num);

  try {
    let previous = { steps: [], blobs: [] };
    try {
      previous = await loadLatestData();
    } catch {
      previous = { steps: [], blobs: [] };
    }

    const updatedAt = new Date().toISOString();
    const rand = crypto.randomBytes(4).toString('hex');
    const pathname = `${DATA_PREFIX}${Date.now()}-${rand}.json`;

    await put(pathname, JSON.stringify({ steps: sanitizedSteps, updatedAt }), {
      access: 'public',
      contentType: 'application/json'
    });

    // Bersihkan file JSON versi sebelumnya
    const oldDataUrls = (previous.blobs || []).map((b) => b.url).filter(Boolean);
    if (oldDataUrls.length) {
      try {
        await del(oldDataUrls);
      } catch {}
    }

    // Bersihkan foto Blob yang sudah dihapus dari daftar langkah
    const activeImages = new Set(sanitizedSteps.map((s) => s.image).filter(Boolean));
    const orphanImages = (previous.steps || [])
      .map((s) => String(s.image || s.image_url || '').trim())
      .filter((url) => isManagedBlobImage(url) && !activeImages.has(url));

    if (orphanImages.length) {
      try {
        await del([...new Set(orphanImages)]);
      } catch {}
    }

    return res.status(200).json({ ok: true, steps: sanitizedSteps, updatedAt });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Gagal menyimpan data tutorial.' });
  }
}
