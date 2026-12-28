/* api.js - menghubungkan Niaga dengan SSO (api.cenil.id) dan niaga-api. Muat SETELAH semua skrip kit.
   Login: portal SSO mengirim kode sekali pakai, ditukar menjadi token. Data tidak disimpan di localStorage, hanya token. */
(function () {
    var SSO = window.SSO_API || 'https://api.cenil.id';
    var API = window.NIAGA_API || 'https://api-niaga.cenil.id';
    var S = auth.sso;

    function token() { try { return localStorage.getItem('niaga.token') || ''; } catch (e) { return ''; } }
    function simpanToken(t) { try { if (t) { localStorage.setItem('niaga.token', t); } else { localStorage.removeItem('niaga.token'); } } catch (e) {} }

    function panggil(dasar, metode, path, body) {
        var h = { 'Content-Type': 'application/json' };
        if (token()) { h.Authorization = 'Bearer ' + token(); }
        return fetch(dasar + path, { method: metode, headers: h, body: body ? JSON.stringify(body) : undefined })
            .catch(function () { throw new Error('Server tidak dapat dihubungi'); })
            .then(function (r) {
                return r.json().then(function (j) {
                    if (j.ok) { return j; }
                    var e = new Error(j.error || 'Gagal'); e.status = r.status; throw e;
                });
            });
    }
    function api(metode, path, body) { return panggil(API, metode, path, body); }

    // tidak memakai dataset tersimpan di peramban; sisa data demo dibuang
    d.service.loaded = true;
    ['niaga.dataset', 'niaga.auth_users', 'niaga.auth_reset', 'niaga.auth_fail'].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });

    var saya = null;
    // tabel yang tidak boleh dibaca peran ini dianggap kosong
    function semua(path, page, kumpul) {
        page = page || 1; kumpul = kumpul || [];
        return api('GET', path + (path.indexOf('?') < 0 ? '?' : '&') + 'limit=100&page=' + page).then(function (r) {
            kumpul = kumpul.concat(r.data);
            return r.data.length && kumpul.length < r.total ? semua(path, page + 1, kumpul) : kumpul;
        }, function (e) { if (e.status === 403) { return []; } throw e; });
    }
    function baris(tb, o) {
        var r = ui.kosong(tb);
        Object.keys(r).forEach(function (k) { if (o[k] !== null && o[k] !== undefined) { r[k] = o[k]; } });
        return r;
    }
    function isi(tb, rows) { dataset[tb].data = rows.map(function (o) { return baris(tb, o); }).sort(function (a, b) { return a.id - b.id; }); }
    function lengkapi(o) { if (o.id && !dataset.pengguna.data.some(function (x) { return x.id == o.id; })) { dataset.pengguna.data.push(baris('pengguna', o)); } }
    function kosongkan() { Object.keys(dataset).forEach(function (tb) { dataset[tb].data = []; }); }
    function lupakan() { simpanToken(''); auth.db.del('auth_session'); saya = null; kosongkan(); }

    function muatTabel(tb) {
        if (tb === 'pesan') {
            return Promise.all([semua('/pesan'), semua('/pesan?kotak=keluar')]).then(function (h) {
                isi('pesan', h[0].concat(h[1]).filter(function (m, i, a) { return a.findIndex(function (x) { return x.id === m.id; }) === i; }));
            });
        }
        if (tb === 'pengguna') {
            return Promise.all([semua('/pengguna'), semua('/pesan/penerima')]).then(function (h) {
                isi('pengguna', h[0].filter(function (x) { return x.id !== saya.id; }));
                lengkapi(saya); h[1].forEach(lengkapi);
            });
        }
        return semua('/' + tb).then(function (rows) { isi(tb, rows); });
    }
    function muat() {
        if (!token()) { lupakan(); return Promise.resolve(); }
        return api('GET', '/saya').then(function (r) {
            saya = r.data;
            return Promise.all(Object.keys(dataset).map(muatTabel)).then(function () {
                auth.db.set('auth_session', { email: saya.email.toLowerCase(), name: saya.nama, at: Date.now() });
            });
        }).catch(function (e) {
            if (e.status === 401) { lupakan(); } else { d.info(e.message); }
        });
    }

    /* ---- terima kode dari portal ---- */
    var h = /^#sso=([A-Za-z0-9_-]{43})&state=([a-f0-9]{32})$/.exec(location.hash);
    if (h) { history.replaceState(null, '', location.pathname + location.search); }
    S.terima = function () {
        if (auth.session()) { return navigate(auth.rute.setelah); }
        var state = S.ingat(S.STATE); S.ingat(S.STATE, null);
        var kode = h && h[2] === state ? h[1] : ''; h = null;
        if (!kode) { return S.gagal('Permintaan login tidak cocok.'); }
        auth.shell('Masuk', 'Memeriksa akun...', '');
        panggil(SSO, 'POST', '/sso/tukar', { klien: appSso.slug, kode: kode })
            .then(function (r) { simpanToken(r.data.token); return muat(); })
            .then(function () {
                if (!saya) { return S.gagal('Akun tidak dapat masuk ke Niaga.'); }
                auth._menu = null;
                navigate(auth.izin('beranda', 'dashboard') ? auth.rute.setelah : auth.rute.beranda);
            }).catch(function (e) { S.gagal(e.message); });
    };

    /* ---- simpan/ubah/hapus: menggantikan penulisan lokal DonatJS ---- */
    function nilai(tb, k, v) {
        var tipe = ui.tipe(tb, k).nama;
        if (tipe === 'ref') { return Number(v) || null; }
        if (tipe === 'number' || tipe === 'rp') { return v === '' || v == null ? '' : Number(v); }
        return String(v == null ? '' : v).trim();
    }
    function kirim(p) {
        var tb = p.t, data = p.data || {};
        if (p.mod === 'delete') {
            return Promise.all(String(p.id).split(',').map(function (id) { return api('DELETE', '/' + tb + '/' + Number(id)); }));
        }
        if (tb === 'pesan') {
            return p.mod === 'create'
                ? api('POST', '/pesan', { penerima_id: Number(data.penerima_id), nama: data.nama, isi: data.isi })
                : api('PUT', '/pesan/' + Number(p.id) + '/dibaca');
        }
        var lama = p.mod === 'update' ? ui.rec(tb, p.id) || {} : null, body = {};
        var kolom = tb === 'pengguna' ? ['nama', 'email', 'peran', 'status'] : dataset[tb].tipe.map(function (t) { return t.id; }).filter(function (k) { return k !== 'id'; });
        kolom.forEach(function (k) {
            if (!(k in data)) { return; }
            var v = nilai(tb, k, data[k]);
            if (lama) { if (String(v == null ? '' : v) === String(nilai(tb, k, lama[k]) == null ? '' : nilai(tb, k, lama[k]))) { return; } }
            else if (v === '' || v === null) { return; }
            body[k] = v;
        });
        // baris catatan kegiatan kasir tidak punya nama: pakai nama kegiatannya
        if (!lama && tb === 'kasir' && !body.nama) { body.nama = data.kegiatan || 'Kasir'; }
        if (!lama) { return api('POST', '/' + tb, body); }
        return Object.keys(body).length ? api('PUT', '/' + tb + '/' + Number(p.id), body) : Promise.resolve();
    }
    d.service.req = function (p, callback) {
        if (!/^(create|update|delete)$/.test(p.mod)) {
            setTimeout(function () { callback(d.service.local(p)); }, 0); return;
        }
        // hapus bisa ikut menghapus rincian di server, jadi muat ulang semuanya
        kirim(p).then(function () { return p.mod === 'delete' ? muat() : muatTabel(p.t); }).then(function () {
            var tb = dataset[p.t];
            callback(JSON.stringify({ status: true, tb: p.t, tipe: tb.tipe, data: tb.data }));
        }).catch(function (e) {
            if (window.katalog) { katalog.st.simpan = false; }
            if (e.status === 401) { lupakan(); navigate('auth/login/1'); }
            d.info(e.message);
        });
    };

    /* ---- keluar, akun ---- */
    auth.logout = function () {
        panggil(SSO, 'POST', '/auth/logout').catch(function () {}).then(function () {
            lupakan(); auth._menu = null; d.info('Anda sudah keluar'); navigate(auth.rute.beranda);
        });
    };
    auth.controller.register = auth.controller.forgot = function () {
        auth.shell('Akun lembaga', 'Akun dan sandi diurus di portal SSO.', '');
    };

    /* ---- rute baru dijalankan setelah data dari server termuat ---- */
    var rute = window.url, siap = muat();
    window.url = function () { var a = arguments; siap.then(function () { rute.apply(null, a); }); };
})();
