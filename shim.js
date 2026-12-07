/* Magnificat — almacenamiento: local (IndexedDB) o en la nube (Firebase) para sincronizar dispositivos */
(function () {
  var clone = function (v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); };

  /* ---------- almacenamiento local ---------- */
  function makeLocal() {
    var NAME = 'selmus-data', mem = {}, subs = [];
    function open() { return new Promise(function (ok, ko) { var r = indexedDB.open(NAME, 1); r.onupgradeneeded = function () { r.result.createObjectStore('kv'); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { ko(r.error); }; }); }
    var ready = open().then(function (d) {
      return new Promise(function (ok) {
        var req = d.transaction('kv').objectStore('kv').openCursor();
        req.onsuccess = function () { var c = req.result; if (c) { mem[c.key] = c.value; c.continue(); } else ok(d); };
        req.onerror = function () { ok(d); };
      });
    }).catch(function () { return null; });
    function persist(path, val) { return ready.then(function (d) { if (!d) return; return new Promise(function (ok) { var t = d.transaction('kv', 'readwrite'); if (val === undefined) t.objectStore('kv').delete(path); else t.objectStore('kv').put(val, path); t.oncomplete = ok; t.onerror = ok; }); }); }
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
          var f = function () { var docs = Object.keys(mem).filter(function (k) { return k.indexOf(path + '/') === 0 && k.split('/').length === depth; }).sort().map(snap); next({ docs: docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false } }); };
          subs.push(f); ready.then(f); return function () { var i = subs.indexOf(f); if (i >= 0) subs.splice(i, 1); };
        } };
    }
    return { db: { doc: docRef, collection: coll },
      all: function () { return ready.then(function () { return clone(mem); }); },
      importAll: function (data) { return ready.then(function () { var ps = []; Object.keys(data).forEach(function (k) { mem[k] = data[k]; ps.push(persist(k, data[k])); }); notify(); return Promise.all(ps); }); } };
  }

  /* ---------- nube (Firestore), cada usuario en magnificat/{uid}/... ---------- */
  function makeCloud(fs, uid) {
    var base = 'magnificat/' + uid + '/';
    function docRef(path) { var r = fs.doc(base + path); return { id: r.id, path: path, get: function () { return r.get(); }, set: function (d) { return r.set(clone(d)); }, update: function (d) { return r.set(clone(d), { merge: true }); }, delete: function () { return r.delete(); }, onSnapshot: function (n, e) { return r.onSnapshot(n, e || function () {}); } }; }
    function coll(path) { var c = fs.collection(base + path); return { path: path, doc: function (id) { return docRef(path + '/' + id); }, onSnapshot: function (n, e) { return c.onSnapshot(n, e || function () {}); } }; }
    return { doc: docRef, collection: coll };
  }

  var local = makeLocal();
  var cfg = window.MAGNIFICAT_FIREBASE;
  var hasFb = !!(cfg && cfg.apiKey && cfg.apiKey.indexOf('PEGA') !== 0 && window.firebase);
  var dbPromise;
  window.magnificatAuth = null;

  if (hasFb) {
    try { if (!firebase.apps.length) firebase.initializeApp(cfg); } catch (e) { hasFb = false; }
  }
  if (hasFb) {
    var auth = firebase.auth(), fs = firebase.firestore();
    try { fs.enablePersistence({ synchronizeTabs: true }).catch(function () {}); } catch (e) {}
    var firstUser = new Promise(function (ok) {
      var done = false; var t = setTimeout(function () { if (!done) { done = true; ok(auth.currentUser); } }, 6000);
      auth.onAuthStateChanged(function (u) { if (!done) { done = true; clearTimeout(t); ok(u); } });
    });
    try { auth.getRedirectResult().catch(function (e) { window.magnificatAuthError = e && (e.code || e.message); }); } catch (e) {}
    function reload() { setTimeout(function () { location.reload(); }, 150); }
    window.magnificatAuth = {
      user: function () { return auth.currentUser; },
      ready: firstUser,
      signIn: function (email, pw) { return auth.signInWithEmailAndPassword(email, pw).then(reload); },
      signUp: function (email, pw) { return auth.createUserWithEmailAndPassword(email, pw).then(reload); },
      reset: function (email) { return auth.sendPasswordResetEmail(email); },
      google: function () { var p = new firebase.auth.GoogleAuthProvider(); return auth.signInWithPopup(p).then(reload).catch(function (e) { if (e && /popup|operation-not-supported|web-storage/.test(e.code || '')) return auth.signInWithRedirect(p); throw e; }); },
      signOut: function () { return auth.signOut().then(reload); },
      localCount: function () { return local.all().then(function (m) { return Object.keys(m).filter(function (k) { return /^sel\//.test(k); }).length + ' selecciones, ' + Object.keys(m).filter(function (k) { return /^cel\//.test(k); }).length + ' celebraciones'; }); },
      uploadLocal: function (onp) {
        var u = auth.currentUser; if (!u) return Promise.reject(new Error('Primero inicia sesión'));
        var cloud = makeCloud(fs, u.uid);
        return local.all().then(function (m) {
          var keys = Object.keys(m).filter(function (k) { return k.split('/').length === 2; });
          keys.sort(function (a, b) { return (a.indexOf('libros/') === 0) - (b.indexOf('libros/') === 0); });
          var i = 0;
          function next() { if (i >= keys.length) return Promise.resolve(keys.length); var k = keys[i++]; if (onp) onp(i, keys.length); return cloud.doc(k).set(m[k]).then(next); }
          return next();
        });
      }
    };
    dbPromise = firstUser.then(function (u) { return u ? makeCloud(fs, u.uid) : local.db; });
  } else {
    dbPromise = Promise.resolve(local.db);
  }

  window.selmusLocal = {
    exportAll: function () { return dbPromise.then(function (db) {
      if (db === local.db || !window.magnificatAuth) return local.all().then(function (m) { return JSON.stringify({ app: 'seleccion-musical', v: 1, at: Date.now(), data: m }); });
      // en la nube: junta las colecciones conocidas
      var cols = ['libros', 'cel', 'sel', 'rya'], out = {};
      return Promise.all(cols.map(function (c) { return new Promise(function (ok) { var un = db.collection(c).onSnapshot(function (s) { s.docs.forEach(function (d) { out[c + '/' + d.id] = d.data(); }); un(); ok(); }, function () { ok(); }); }); }))
        .then(function () { return JSON.stringify({ app: 'seleccion-musical', v: 1, at: Date.now(), data: out }); });
    }); },
    importAll: function (txt) { var o = JSON.parse(txt); if (!o || o.app !== 'seleccion-musical' || !o.data) throw new Error('Este archivo no es un respaldo de Magnificat');
      return dbPromise.then(function (db) { if (db === local.db) return local.importAll(o.data); return Object.keys(o.data).reduce(function (p, k) { return p.then(function () { return db.doc(k).set(o.data[k]); }); }, Promise.resolve()); }); }
  };

  var user = { canEdit: function () { return Promise.resolve(true); }, isOwner: function () { return Promise.resolve(true); }, can: function () { return Promise.resolve(true); } };
  var downloads = { save: function (r) {
    var blob = r.data instanceof Blob ? r.data : new Blob([r.data]);
    var u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = r.filename || 'archivo';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
    return Promise.resolve({ status: 'saved' });
  } };
  window.claude = { use: function (n) { if (n === 'db') return dbPromise; return Promise.resolve({ user: user, downloads: downloads }[n] || null); } };
})();
