// api/inbox/pull.js
// El dispositivo recoge las tareas que llegaron a su buzón.
//
//   POST   /api/inbox/pull  { code, activar? }  → { activo, items:[{ id, titulo, grupo, urgencia, dia, plazo, at }] }
//   DELETE /api/inbox/pull?code=<32hex>         → { ok }   (desactiva y vacía el buzón)
//
// El buzón se guarda bajo la llave derivada (inboxToken), así que el código no
// queda escrito en la base. Recoger saca las tareas de la lista (LPOP), de modo
// que cada una llega una sola vez.

import { upstash, cmd, keys, TTL, validCode, normCode, inboxToken, parseJSON, fail, noStorage } from '../_store.js';

const POR_VEZ = 50;

export default async function handler(req, res) {
  const db = upstash();
  if (!db) return noStorage(res);
  res.setHeader('Cache-Control', 'no-store');

  try {
    if (req.method === 'DELETE') {
      const code = normCode(req.query?.code);
      if (!validCode(code)) return res.status(400).json({ error: 'Código inválido.' });
      const token = await inboxToken(code);
      await cmd(db, ['DEL', keys.inboxOn(token), keys.inbox(token)]);
      return res.status(200).json({ ok: true });
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, DELETE');
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const code = normCode(req.body?.code);
    if (!validCode(code)) return res.status(400).json({ error: 'Código inválido.' });
    const token = await inboxToken(code);
    const on = keys.inboxOn(token);

    if (req.body?.activar === true) {
      await cmd(db, ['SET', on, '1', 'EX', TTL]);
    } else if (!(await cmd(db, ['EXISTS', on]))) {
      return res.status(200).json({ activo: false, items: [] });
    } else {
      await cmd(db, ['EXPIRE', on, TTL]);
    }

    const raw = await cmd(db, ['LPOP', keys.inbox(token), POR_VEZ]);
    const items = (Array.isArray(raw) ? raw : []).map(parseJSON).filter(x => x && x.titulo);
    return res.status(200).json({ activo: true, items });
  } catch (err) {
    return fail(res, err);
  }
}
