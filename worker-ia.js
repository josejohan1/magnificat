// Magnificat · servidor de IA (Cloudflare Worker)
// Guarda la llave de Claude en secreto y solo atiende a usuarios con sesión iniciada en tu app.
// Variables que debes crear en Cloudflare (Settings → Variables and Secrets):
//   ANTHROPIC_API_KEY  (Secret)  tu llave de console.anthropic.com
//   FIREBASE_PROJECT   (Text)    magnificat-3d459
//   ALLOWED_EMAILS     (Text)    correos permitidos separados por coma (opcional; vacío = cualquier cuenta de tu app)
//   ALLOWED_ORIGIN     (Text)    https://josejohan1.github.io
//   YOUTUBE_API_KEY    (Secret)  llave de YouTube Data API v3 (para "▶ Escuchar"; opcional)

const MODEL = 'claude-sonnet-5-5';

export default {
  async fetch(req, env) {
    const origin = env.ALLOWED_ORIGIN || '*';
    const cors = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' };
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'content-type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return json({ error: 'Usa POST' }, 405);

    // 1) verificar que quien llama inició sesión en tu app (token de Firebase)
    const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    let user;
    try { user = await verifyFirebaseToken(tok, env.FIREBASE_PROJECT); }
    catch (e) { return json({ error: 'Inicia sesión en Magnificat para usar la IA.' }, 401); }
    const allowed = (env.ALLOWED_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    if (allowed.length && !allowed.includes(String(user.email || '').toLowerCase())) return json({ error: 'Esta cuenta no tiene permiso para usar la IA.' }, 403);

    // 2) leer los datos de la celebración (solo estos campos; el servidor arma el pedido)
    let d;
    try { d = await req.json(); } catch (e) { return json({ error: 'Datos no válidos' }, 400); }
    const cut = (s, n) => String(s || '').slice(0, n);

    // ▶ Escuchar: buscar el video en YouTube
    if (d.accion === 'youtube') {
      if (!env.YOUTUBE_API_KEY) return json({ error: 'Falta YOUTUBE_API_KEY en el servidor.' }, 501);
      const q = cut(d.q, 160).trim(); if (!q) return json({ error: 'Falta el título' }, 400);
      const u = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=8&relevanceLanguage=es&q=' + encodeURIComponent(q) + '&key=' + env.YOUTUBE_API_KEY;
      const yr = await fetch(u); const yj = await yr.json().catch(() => ({}));
      if (!yr.ok) return json({ error: 'YouTube respondió ' + yr.status, detalle: JSON.stringify(yj).slice(0, 300) }, 502);
      const items = (yj.items || []).filter(x => x.id && x.id.videoId).map(x => ({ id: x.id.videoId, title: (x.snippet && x.snippet.title) || '', channel: (x.snippet && x.snippet.channelTitle) || '' }));
      if (!items.length) return json({ id: '', items: [] });
      return json({ id: items[0].id, title: items[0].title, channel: items[0].channel, items });
    }

    // Saludo inicial
    if (d.accion === 'saludo') {
      const datosS = [`Celebración: ${cut(d.titulo, 160)}`, d.tiempo ? `Tiempo litúrgico: ${cut(d.tiempo, 60)}` : '', d.hora ? `Hora: ${cut(d.hora, 40)}` : '', d.celebrante ? `Sacerdote celebrante: ${cut(d.celebrante, 80)}` : '', d.entrada ? `Canto de entrada: ${cut(d.entrada, 120)}` : '', d.difunto ? `Funeral de: ${cut(d.difunto, 80)}` : ''].filter(Boolean).join('\n');
      const pS = `${datosS}\n\nEscribe en español un saludo inicial breve (60 a 90 palabras) que el comentarista o el director del coro leerá antes de comenzar la Misa. Debe: saludar y dar la bienvenida, mencionar la celebración y su tiempo litúrgico con una frase cálida, decir quién preside si se indica, pedir con amabilidad que apaguen o silencien los celulares, pedir que se pongan de pie e invitar a todos a cantar el canto de entrada por su nombre. Un solo párrafo, sin título. Que sea distinto de la versión anterior: ${cut(d.anterior, 600)}`;
      const t = await claude(env, 'Eres un comentarista litúrgico católico hispano, cálido y breve.', pS, 400);
      return t.error ? json(t, 502) : json({ text: t.text });
    }

    const lects = Array.isArray(d.lecturas) ? d.lecturas.slice(0, 12).map(l => `- ${cut(l.tipo, 40)} (${cut(l.cita, 80)}): ${cut(l.texto, 600)}`).join('\n') : '';
    const datos = [
      `Celebración: ${cut(d.titulo, 160)}`,
      d.detalle ? `Detalle: ${cut(d.detalle, 160)}` : '',
      d.tiempo ? `Tiempo litúrgico: ${cut(d.tiempo, 60)}` : '',
      d.difunto ? `Es una celebración de exequias por: ${cut(d.difunto, 80)}` : '',
      lects ? `Lecturas del día:\n${lects}` : 'No se indicaron lecturas.'
    ].filter(Boolean).join('\n');

    const system = 'Eres un agente pastoral católico hispano que prepara la Misa con el ministerio de música. Escribes reflexiones breves, cálidas y fieles a la Escritura y a la enseñanza de la Iglesia.';
    const prompt = `${datos}\n\nEscribe en español una reflexión breve sobre esta celebración, de 110 a 150 palabras, en un solo párrafo, para leerla en voz alta antes de la Misa. Relaciona la primera lectura, la segunda y el Evangelio entre sí y con la vida de la comunidad. Usa un tono pastoral y sencillo. No pongas título, viñetas ni comillas largas, y no inventes citas textuales que no aparezcan en los datos.${d.difunto ? ' Es un funeral: habla con delicadeza y esperanza en la resurrección, menciona al difunto por su nombre y acompaña a su familia.' : ''}`;

    // 3) pedirle la reflexión a Claude
    const t = await claude(env, system, prompt, 700);
    return t.error ? json(t, 502) : json({ text: t.text });
  }
};

async function claude(env, system, prompt, max) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: max, system, messages: [{ role: 'user', content: prompt }] })
  });
  if (!r.ok) { const t = await r.text(); return { error: 'La IA no respondió (' + r.status + ').', detalle: t.slice(0, 300) }; }
  const out = await r.json();
  return { text: (out.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim() };
}

// Verifica un ID token de Firebase (RS256) con las llaves públicas de Google.
async function verifyFirebaseToken(token, projectId) {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('token');
  const dec = s => JSON.parse(new TextDecoder().decode(b64(s)));
  const header = dec(parts[0]), p = dec(parts[1]);
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== 'RS256') throw new Error('alg');
  if (p.aud !== projectId || p.iss !== 'https://securetoken.google.com/' + projectId) throw new Error('aud');
  if (!p.sub || p.exp < now || p.iat > now + 300) throw new Error('exp');
  const jwks = await (await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com', { cf: { cacheTtl: 3600 } })).json();
  const jwk = (jwks.keys || []).find(k => k.kid === header.kid);
  if (!jwk) throw new Error('kid');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('firma');
  return { uid: p.sub, email: p.email || '' };
}
function b64(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
