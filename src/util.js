export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const str = (v, max) => String(v ?? '').trim().slice(0, max);

// 0812..., +62812..., 62812... dianggap nomor yang sama (disimpan sebagai 0812...)
export function normalizeWhatsapp(raw) {
  let d = String(raw ?? '').replace(/[^\d+]/g, '');
  if (d.startsWith('+62')) d = '0' + d.slice(3);
  else if (d.startsWith('62')) d = '0' + d.slice(2);
  return /^0\d{7,14}$/.test(d) ? d : null;
}

// Membungkus handler async supaya error masuk ke penangan error Express
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const bad = (msg) => new HttpError(400, msg);
