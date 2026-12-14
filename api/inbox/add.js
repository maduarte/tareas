// api/inbox/add.js
// Deja tareas en el buzón de un dispositivo, desde fuera de la app.
//
//   POST /api/inbox/add   Authorization: Bearer <llave del buzón, 64hex>
//        { titulo, grupo?, urgencia?, dia?, plazo? }   o   { tareas:[…] }   → { ok, n }
//
// La llave se deriva del código del dispositivo (inboxToken en _store.js) y solo
// permite escribir en el buzón. El dispositivo recoge lo que llegó con
// api/inbox/pull.js. Si el buzón no está activado en el dispositivo, no se acepta.

import { upstash, cmd, keys, validToken, fail, noStorage } from '../_store.js';

const TTL_INBOX = 60 * 60 * 24 * 30; // lo no recogido en 30 días se borra
const MAX_PEND = 50;                  // tareas esperando en el buzón
const MAX_POR_ENVIO = 20;
const URGENCIAS = new Set(['alta', 'media', 'baja']);
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function limpiar(it) {
  if (!it || typeof it.titulo !== 'string' || !it.titulo.trim()) return null;
  const plazo = typeof it.plazo === 'string' && Number.isFinite(new Date(it.plazo).getTime()) ? new Date(it.plazo).toISOString() : null;
  if (it.plazo != null && it.plazo !== '' && !plazo) return null;
  if (it.dia != null && it.dia !== '' && !FECHA_RE.test(it.dia)) return null;
  if (it.urgencia != null && it.urgencia !== '' && !URGENCIAS.has(it.urgencia)) return null;
  return {
    id: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    titulo: it.titulo.trim().slice(0, 200),
    grupo: typeof it.grupo === 'string' ? it.grupo.trim().slice(0, 60) : '',
    urgencia: URGENCIAS.has(it.urgencia) ? it.urgencia : null,
    dia: FECHA_RE.test(it.dia || '') ? it.dia : null,
    plazo,
    at: new Date().toISOString()
  };
}

export default async function handler(req, res) {
  const db = upstash();
  if (!db) return noStorage(res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const auth = String(req.headers.authorization || '');
    const token = (auth.startsWith('Bearer ') ? auth.slice(7) : '').trim().toLowerCase();
    if (!validToken(token)) return res.status(401).json({ error: 'Llave inválida.' });

    const body = req.body || {};
    const crudas = Array.isArray(body.tareas) ? body.tareas : [body];
    if (!crudas.length || crudas.length > MAX_POR_ENVIO) return res.status(400).json({ error: 'Datos inválidos.' });
    const items = crudas.map(limpiar);
    if (items.some(x => !x)) return res.status(400).json({ error: 'Datos inválidos.' });

    if (!(await cmd(db, ['EXISTS', keys.inboxOn(token)]))) {
      return res.status(404).json({ error: 'El buzón no está activado en el dispositivo.' });
    }
    const key = keys.inbox(token);
    const pend = Number(await cmd(db, ['LLEN', key])) || 0;
    if (pend + items.length > MAX_PEND) return res.status(429).json({ error: 'El buzón está lleno. Abre la app para recoger las tareas.' });

    await cmd(db, ['RPUSH', key, ...items.map(x => JSON.stringify(x))]);
    await cmd(db, ['EXPIRE', key, TTL_INBOX]);
    return res.status(200).json({ ok: true, n: items.length });
  } catch (err) {
    return fail(res, err);
  }
}
