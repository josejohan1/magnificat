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
      const items = (yj.items || []).filter(x => x.id && x.id.videoId).map(x => ({ id: x.id.videoId, title: (x.snippet && x.snippet.title) || '', channel: (x.snippet && x.snippet.channelTitle) || '', desc: ((x.snippet && x.snippet.description) || '').slice(0, 200) }));
      if (!items.length) return json({ id: '', items: [] });
      return json({ id: items[0].id, title: items[0].title, channel: items[0].channel, items });
    }

    // Leer una partitura, letra con acordes o tablatura (texto de la primera página o una foto)
    if (d.accion === 'partitura') {
      const texto = cut(d.texto, 4000);
      const img = typeof d.imagen === 'string' && /^[A-Za-z0-9+/=]+$/.test(d.imagen.slice(0, 200)) ? d.imagen.slice(0, 2000000) : '';
      if (!texto && !img) return json({ error: 'Falta el texto o la imagen' }, 400);
      const ask = 'Esto es la primera página de una partitura, una hoja con letra y acordes o una tablatura de un canto litúrgico. ' +
        'Extrae los datos para buscar el canto en YouTube. Responde SOLO con JSON, sin texto extra: ' +
        '{"titulo":"","compositor":"","letra":"","numero":"","libro":"","antifona":"","otros":""}. ' +
        'compositor = quien compuso la música (o el autor si solo hay uno); letra = autor del texto si es distinto; numero = número del canto en su himnario o libro si aparece; ' +
        'libro = nombre del himnario, colección o editorial si aparece (por ejemplo Flor y Canto, Cantos del Pueblo de Dios, OCP, GIA, WLP); antifona = el estribillo o antífona en español si es un salmo o tiene estribillo; otros = otras palabras útiles (salmo y número, idioma, bilingüe). ' +
        'Deja vacío lo que no aparezca. No inventes.' + (texto ? '\n\nTexto de la página:\n' + texto : '');
      const content = img ? [{ type: 'image', source: { type: 'base64', media_type: d.tipo === 'image/png' ? 'image/png' : 'image/jpeg', data: img } }, { type: 'text', text: ask }] : ask;
      const t = await claude(env, 'Lees partituras y hojas de cantos con precisión. Respondes solo JSON válido.', content, 400);
      if (t.error) return json(t, 502);
      try { return json(JSON.parse((t.text.match(/\{[\s\S]*\}/) || ['{}'])[0])); } catch (e) { return json({}); }
    }

    // Escoger el mejor video de YouTube para un canto
    if (d.accion === 'elegir') {
      const c = d.canto || {};
      const vids = Array.isArray(d.videos) ? d.videos.slice(0, 20).map((v, i) => `${i + 1}. id=${cut(v.id, 20)} | título: ${cut(v.title, 160)} | canal: ${cut(v.channel, 80)}${v.desc ? ' | descripción: ' + cut(v.desc, 200) : ''}`).join('\n') : '';
      if (!vids) return json({ id: '' });
      const ficha = [`Canto: ${cut(c.titulo, 160)}`, c.compositor ? `Compositor/autor: ${cut(c.compositor, 120)}` : '', c.misa ? `Parte de la misa cantada: ${cut(c.misa, 80)}` : '', c.numero ? `Número: ${cut(c.numero, 20)}` : '', c.libro ? `Libro: ${cut(c.libro, 80)}` : '', c.otros ? `Otros datos: ${cut(c.otros, 500)}` : ''].filter(Boolean).join('\n');
      const ask = `${ficha}\n\nVideos encontrados en YouTube:\n${vids}\n\nEscoge el video que es ESTE mismo canto (mismo título y, si se conoce, mismo compositor o misa). ` +
        (c.ocp ? 'El canto es de un libro de OCP (Flor y Canto / Responde y Aclama): si hay una versión del canal de OCP del mismo canto, prefiérela. ' : '') +
        'Si el compositor aparece en el título, el canal o la descripción, es una señal fuerte. Si hay varios videos del mismo compositor y del mismo salmo, escoge el que tiene la misma antífona o estribillo que el texto de la partitura (puede estar traducida con otras palabras). No escojas un canto distinto con el mismo nombre de otro compositor o de otra misa. ' +
        'Responde SOLO con JSON: {"id":"<id del video o vacío si ninguno es este canto>","seguro":true|false}';
      const t = await claude(env, 'Eres un músico litúrgico que identifica cantos con precisión. Respondes solo JSON válido.', ask, 120);
      if (t.error) return json(t, 502);
      try { return json(JSON.parse((t.text.match(/\{[\s\S]*\}/) || ['{}'])[0])); } catch (e) { return json({ id: '' }); }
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
