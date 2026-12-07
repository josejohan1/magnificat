/* Selección Musical — almacenamiento local (reemplaza los servicios de Claude) */
(function () {
  var NAME = 'selmus-data', mem = {}, subs = [], ready;
  function open() { return new Promise(function (ok, ko) { var r = indexedDB.open(NAME, 1); r.onupgradeneeded = function () { r.result.createObjectStore('kv'); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { ko(r.error); }; }); }
  ready = open().then(function (d) {
    return new Promise(function (ok) {
      var t = d.transaction('kv'), st = t.objectStore('kv'), req = st.openCursor();
      req.onsuccess = function () { var c = req.result; if (c) { mem[c.key] = c.value; c.continue(); } else ok(d); };
      req.onerror = function () { ok(d); };
    });
  }).catch(function () { return null; });
  function persist(path, val) { return ready.then(function (d) { if (!d) return; return new Promise(function (ok) { var t = d.transaction('kv', 'readwrite'); if (val === undefined) t.objectStore('kv').delete(path); else t.objectStore('kv').put(val, path); t.oncomplete = ok; t.onerror = ok; }); }); }
  var clone = function (v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); };
  function notify() { subs.slice().forEach(function (f) { try { f(); } catch (e) {} }); }
  function snap(path) { var d = mem[path]; return { id: path.split('/').pop(), exists: !!d, data: function () { return clone(d); }, metadata: { fromCache: false, hasPendingWrites: false } }; }
  function docRef(path) {
    return { id: path.split('/').pop(), path: path,
      get: function () { return ready.then(function () { return snap(path); }); },
      set: function (d) { mem[path] = clone(d); notify(); return persist(path, mem[path]); },
      update: function (d) { mem[path] = Object.assign(mem[path] || {}, clone(d)); notify(); return persist(path, mem[path]); },
      delete: function () { delete mem[path]; notify(); return persist(path, undefined); },
      onSnapshot: function (next) { var f = function () { next(snap(path)); }; subs.push(f); ready.then(f); return function () { var i = subs.indexOf(f); if (i >= 0) subs.splice(i, 1); }; } };
  }
  function coll(path) {
    var depth = path.split('/').length + 1;
    return { path: path, doc: function (id) { return docRef(path + '/' + id); },
      onSnapshot: function (next) {
        var f = function () { var docs = Object.keys(mem).filter(function (k) { return k.indexOf(path + '/') === 0 && k.split('/').length === depth; }).sort().map(snap); next({ docs: docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false }, docChanges: function () { return []; } }); };
        subs.push(f); ready.then(f); return function () { var i = subs.indexOf(f); if (i >= 0) subs.splice(i, 1); };
      } };
  }
  var db = { doc: docRef, collection: coll };
  window.selmusLocal = {
    exportAll: function () { return ready.then(function () { return JSON.stringify({ app: 'seleccion-musical', v: 1, at: Date.now(), data: mem }); }); },
    importAll: function (txt) { var o = JSON.parse(txt); if (!o || o.app !== 'seleccion-musical' || !o.data) throw new Error('Este archivo no es un respaldo de Selección Musical'); return ready.then(function () { var ps = []; Object.keys(o.data).forEach(function (k) { mem[k] = o.data[k]; ps.push(persist(k, o.data[k])); }); notify(); return Promise.all(ps); }); }
  };
  var user = { canEdit: function () { return Promise.resolve(true); }, isOwner: function () { return Promise.resolve(true); }, can: function () { return Promise.resolve(true); } };
  var downloads = { save: function (r) {
    var blob = r.data instanceof Blob ? r.data : new Blob([r.data]);
    var u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = r.filename || 'archivo';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
    return Promise.resolve({ status: 'saved' });
  } };
  window.claude = { use: function (n) { return Promise.resolve({ db: db, user: user, downloads: downloads }[n] || null); } };
})();
