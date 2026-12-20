import crypto from 'node:crypto';
import { put } from '@vercel/blob';

const MAX_BYTES = 3 * 1024 * 1024; // 3 MB setelah kompresi (batas body serverless Vercel umumnya ~4.5 MB)
const EXT_MAP = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif'
};

function isPasswordValid(input, expected) {
  if (typeof input !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method tidak diizinkan.' });
  }

  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) {
    return res.status(500).json({ error: 'ADMIN_PASSWORD belum diatur di Environment Variables Vercel.' });
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(500).json({ error: 'Vercel Blob belum terhubung (BLOB_READ_WRITE_TOKEN kosong).' });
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

  const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    return res.status(400).json({ error: 'Format gambar tidak valid.' });
  }

  const header = dataUrl.slice(0, commaIdx);
  const b64 = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');
  const headerMatch = header.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64$/i);

  if (!headerMatch || !b64) {
    return res.status(400).json({ error: 'Format file harus PNG, JPG, WebP, atau GIF.' });
  }

  const rawMime = headerMatch[1].toLowerCase();
  const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const ext = EXT_MAP[mime] || 'webp';
  const buffer = Buffer.from(b64, 'base64');

  if (!buffer.length) {
    return res.status(400).json({ error: 'Data gambar kosong.' });
  }
  if (buffer.length > MAX_BYTES) {
    return res.status(413).json({ error: 'Ukuran gambar terlalu besar (maks 3 MB).' });
  }

  const rand = crypto.randomBytes(4).toString('hex');
  const pathname = `tutorial/img-${Date.now()}-${rand}.${ext}`;

  try {
    const blob = await put(pathname, buffer, {
      access: 'public',
      contentType: mime
    });
    return res.status(200).json({ url: blob.url, size: buffer.length });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Gagal mengunggah gambar ke Vercel Blob.' });
  }
}
