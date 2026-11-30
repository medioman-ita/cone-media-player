/* Cone Media Player - lettore multimediale stile VLC per LG webOS */
(function () {
  'use strict';
  // Compatibilità con i browser delle TV LG più vecchie (webOS 3–6)
  var EP = Element.prototype;
  if (!EP.matches) EP.matches = EP.webkitMatchesSelector || EP.msMatchesSelector;
  if (!EP.closest) EP.closest = function (sel) { var el = this; while (el && el.nodeType === 1) { if (el.matches(sel)) return el; el = el.parentNode; } return null; };
  var $ = function (id) { return document.getElementById(id); };
  var v = $('video');

  // Codici tasti telecomando LG
  var K = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, ESC: 27,
    PLAY: 415, PAUSE: 19, STOP: 413, FF: 417, RW: 412, RED: 403, GREEN: 404,
    YELLOW: 405, BLUE: 406, CH_UP: 33, CH_DOWN: 34, INFO: 457 };

  var state = {
    list: load('pl', []), idx: -1, loop: load('loop', 0), shuffle: load('shuf', false),
    rates: [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4], aspect: 0, subTracks: [], uiTimer: 0
  };

  function load(k, d) { try { var x = localStorage.getItem('cmp_' + k); return x === null ? d : JSON.parse(x); } catch (e) { return d; } }
  function save(k, val) { try { localStorage.setItem('cmp_' + k, JSON.stringify(val)); } catch (e) {} }
  function fmt(t) {
    if (!isFinite(t)) return '--:--';
    t = Math.floor(t); var h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  var osdT;
  function osd(msg) { var o = $('osd'); o.textContent = msg; o.classList.add('show'); clearTimeout(osdT); osdT = setTimeout(function () { o.classList.remove('show'); }, 1800); }
  function nameOf(url) { try { return decodeURIComponent(url.split('?')[0].split('/').pop()) || url; } catch (e) { return url; } }

  /* ---------- Playlist ---------- */
  function addItems(items, play) {
    var start = state.list.length;
    state.list = state.list.concat(items); save('pl', state.list); renderPl();
    if (play) playIdx(start);
  }
  function renderPl() {
    var ul = $('plist'); ul.innerHTML = '';
    state.list.forEach(function (it, i) {
      var li = document.createElement('li'); li.className = 'f' + (i === state.idx ? ' playing' : '');
      li.tabIndex = 0; li.textContent = it.title; li.dataset.idx = i; ul.appendChild(li);
    });
  }
  function playIdx(i) {
    if (i < 0 || i >= state.list.length) return;
    state.idx = i; var it = state.list[i];
    clearSubs(); v.src = it.url; v.load();
    var p = v.play(); if (p && p.catch) p.catch(function (e) { osd('Errore: ' + e.message); });
    autoSub(it); $('title').textContent = it.title; $('splash').classList.add('hidden'); renderPl();
    osd(it.title);
  }
  function nextIdx(dir) {
    var n = state.list.length; if (!n) return -1;
    if (state.shuffle && n > 1) { var r; do { r = Math.floor(Math.random() * n); } while (r === state.idx); return r; }
    var j = state.idx + dir;
    if (j >= n) return state.loop === 1 ? 0 : -1;
    if (j < 0) return state.loop === 1 ? n - 1 : 0;
    return j;
  }

  // Parser M3U / M3U8 (non HLS) / PLS
  function parsePlaylist(text, base) {
    var out = [], title = null;
    var abs = function (u) { try { return new URL(u, base).href; } catch (e) { return u; } };
    if (/^\[playlist\]/im.test(text)) {
      var files = {}, titles = {};
      text.split(/\r?\n/).forEach(function (l) {
        var m = l.match(/^File(\d+)=(.*)$/i); if (m) files[m[1]] = m[2].trim();
        m = l.match(/^Title(\d+)=(.*)$/i); if (m) titles[m[1]] = m[2].trim();
      });
      Object.keys(files).forEach(function (k) { out.push({ url: abs(files[k]), title: titles[k] || nameOf(files[k]) }); });
      return out;
    }
    text.split(/\r?\n/).forEach(function (l) {
      l = l.trim(); if (!l) return;
      if (l.indexOf('#EXTINF') === 0) { title = l.substring(l.indexOf(',') + 1).trim(); return; }
      if (l[0] === '#') return;
      out.push({ url: abs(l), title: title || nameOf(l) }); title = null;
    });
    return out;
  }

  function openUrl(url) {
    url = url.trim(); if (!url) return;
    var low = url.split('?')[0].toLowerCase();
    if (/\.(m3u|pls)$/.test(low)) {
      osd('Caricamento playlist…');
      fetchText(url, function (txt) {
        if (/#EXT-X-(TARGETDURATION|STREAM-INF)/.test(txt)) return addItems([{ url: url, title: nameOf(url) }], true);
        var items = parsePlaylist(txt, url);
        if (!items.length) return osd('Playlist vuota');
        addItems(items, true); osd(items.length + ' elementi aggiunti');
      });
    } else {
      addItems([{ url: url, title: nameOf(url) }], true); // HLS/DASH/MP4/MKV ecc. gestiti dal decoder TV
    }
    var rec = load('recent', []).filter(function (u) { return u !== url; }); rec.unshift(url); save('recent', rec.slice(0, 10));
  }
  function fetchText(url, cb) {
    var x = new XMLHttpRequest(); x.open('GET', url);
    x.onload = function () { cb(x.responseText); };
    x.onerror = function () { osd('Impossibile scaricare ' + nameOf(url)); };
    x.send();
  }

  /* ---------- Esploratore file locali (servizio Luna) ---------- */
  var SVC = 'luna://com.conemedia.player.service/';
  function luna(method, params, cb, timeoutMs) {
    if (!window.PalmServiceBridge) return cb({ returnValue: false, errorText: 'Disponibile solo sulla TV' });
    var b = new PalmServiceBridge(), done = false;
    var t = setTimeout(function () { if (!done) { done = true; cb({ returnValue: false, errorText: 'Il servizio interno non risponde (' + method + ')' }); } }, timeoutMs || 10000);
    b.onservicecallback = function (r) {
      if (done) return; done = true; clearTimeout(t);
      try { cb(JSON.parse(r)); } catch (e) { cb({ returnValue: false, errorText: 'Risposta non valida' }); }
    };
    luna.keep = luna.keep || []; luna.keep.push(b); // evita che il bridge venga eliminato prima della risposta
    b.call(SVC + method, JSON.stringify(params || {}));
  }
  function sz(n) { return n > 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : (n / 1048576).toFixed(0) + ' MB'; }
  function fileUrl(p) { return 'file://' + p.split('/').map(encodeURIComponent).join('/'); }
  var VIDEO_AUDIO = /\.(mkv|mp4|m4v|mov|avi|webm|ts|m2ts|mts|mpg|mpeg|wmv|flv|3gp|mp3|aac|flac|wav|ogg|m4a|opus|wma)$/i;
  function browse(dir, parent) {
    if (!dir) return luna('roots', {}, function (r) {
      if (!r.returnValue || !r.roots.length) return dialog('Apri file', { html: '<p>' + (r.errorText || 'Nessuna chiavetta USB o disco trovato. Collegalo alla TV e riprova.') + '</p>' +
        (r.debug && r.debug.length ? '<p style="font-size:20px;color:#888">Dettagli: ' + r.debug.join(' · ') + '</p>' : ''), items: [{ label: 'Riprova', fn: A.openFile }, { label: 'Chiudi', fn: function () {} }] });
      if (r.roots.length === 1) return browse(r.roots[0].path, null);
      dialog('Apri file › Dispositivi', { items: r.roots.map(function (x) { return { label: '💾 ' + x.name, fn: function () { browse(x.path, null); } }; }) });
    });
    luna('list', { path: dir }, function (r) {
      if (!r.returnValue) return osd('Errore: ' + r.errorText);
      var up = parent === null ? null : dir.replace(/\/[^\/]+$/, '');
      var items = [{ label: '⬆ ' + (up ? '..' : 'Dispositivi'), fn: function () { up ? browse(up, '') : browse(null); } }];
      var media = r.items.filter(function (x) { return !x.dir && VIDEO_AUDIO.test(x.name); });
      if (media.length > 1) items.push({ label: '▶ Riproduci tutta la cartella (' + media.length + ')', fn: function () {
        addItems(media.map(function (x) { return { url: fileUrl(x.path), title: x.name, local: x.path }; }), true); } });
      r.items.forEach(function (x) {
        if (x.dir) return items.push({ label: '📁 ' + x.name, fn: function () { browse(x.path, dir); } });
        if (/\.(srt|vtt)$/i.test(x.name)) return items.push({ label: '💬 ' + x.name, fn: function () { loadLocalSub(x.path); } });
        if (/\.(m3u|pls)$/i.test(x.name)) return items.push({ label: '📃 ' + x.name, fn: function () {
          luna('readText', { path: x.path }, function (t) { if (t.returnValue) addItems(parsePlaylist(t.text, fileUrl(x.path)), true); }); } });
        items.push({ label: (/\.(mp3|aac|flac|wav|ogg|m4a|opus|wma)$/i.test(x.name) ? '🎵 ' : '🎬 ') + x.name + '  (' + sz(x.size) + ')',
          fn: function () { addItems([{ url: fileUrl(x.path), title: x.name, local: x.path }], true); } });
      });
      dialog('📂 ' + dir, { items: items });
    });
  }
  /* ---------- Server DLNA / UPnP ---------- */
  function dlnaServers() {
    dialog('Server multimediali', { html: '<p>Ricerca dei server nella rete…</p>' });
    luna('dlnaDiscover', {}, function (r) {
      if (!r.returnValue) return dialog('Server multimediali', { html: '<p>Errore: ' + r.errorText + '</p>', items: [{ label: 'Riprova', fn: dlnaServers }, { label: 'Chiudi', fn: function () {} }] });
      if (!r.servers.length) return dialog('Server multimediali', { html: '<p>Nessun server DLNA trovato. Controlla che il server (Plex, Jellyfin, Emby, Kodi, NAS, Windows Media Player…) sia acceso, abbia la condivisione DLNA attiva e sia sulla stessa rete della TV.</p>',
        items: [{ label: 'Riprova', fn: dlnaServers }, { label: 'Chiudi', fn: function () {} }] });
      dialog('Server multimediali', { items: r.servers.map(function (sv) { return { label: '🖧 ' + sv.name, fn: function () { dlnaBrowse(sv, '0', [], sv.name); } }; }) });
    }, 20000);
  }
  function dlnaBrowse(sv, id, trail, title) {
    dialog('🖧 ' + title, { html: '<p>Caricamento…</p>' });
    luna('dlnaBrowse', { control: sv.control, id: id }, function (r) {
      var back = trail.length ? trail[trail.length - 1] : null;
      var items = [{ label: '⬆ ' + (back ? '..' : 'Elenco server'), fn: function () { back ? dlnaBrowse(sv, back.id, trail.slice(0, -1), back.title) : dlnaServers(); } }];
      if (!r.returnValue) return dialog('🖧 ' + title, { html: '<p>Errore: ' + r.errorText + '</p>', items: items });
      var media = r.items.filter(function (x) { return !x.dir && x.kind !== 'image'; });
      if (media.length > 1) items.push({ label: '▶ Riproduci tutta la cartella (' + media.length + ')', fn: function () {
        addItems(media.map(function (x) { return { url: x.url, title: x.name }; }), true); } });
      r.items.forEach(function (x) {
        if (x.dir) return items.push({ label: '📁 ' + x.name, fn: function () { dlnaBrowse(sv, x.id, trail.concat([{ id: id, title: title }]), x.name); } });
        if (x.kind === 'image') return;
        items.push({ label: (x.kind === 'audio' ? '🎵 ' : '🎬 ') + x.name + (x.size ? '  (' + sz(x.size) + ')' : ''),
          fn: function () { addItems([{ url: x.url, title: x.name }], true); } });
      });
      dialog('🖧 ' + title, { items: items });
    }, 15000);
  }

  // Carica automaticamente un .srt con lo stesso nome del video
  function autoSub(it) {
    if (!it.local) return;
    var base = it.local.replace(/\.[^.\/]+$/, '');
    ['.srt', '.it.srt', '.ita.srt', '.vtt'].forEach(function (ext) {
      luna('readText', { path: base + ext }, function (r) { if (r.returnValue) addSubText(r.text, 'Esterno ' + ext); });
    });
  }
  function loadLocalSub(p) { luna('readText', { path: p }, function (r) { if (r.returnValue) addSubText(r.text, p.split('/').pop()); else osd(r.errorText); }); }

  /* ---------- Sottotitoli (SRT → VTT) ---------- */
  function clearSubs() { Array.prototype.slice.call(v.querySelectorAll('track')).forEach(function (t) { v.removeChild(t); }); }
  function srt2vtt(s) {
    return 'WEBVTT\n\n' + s.replace(/\r/g, '').replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2');
  }
  function loadSub(url) {
    fetchText(url, function (txt) { addSubText(txt, nameOf(url)); });
  }
  function addSubText(txt, label) {
    {
      if (!/^WEBVTT/.test(txt)) txt = srt2vtt(txt);
      var blob = URL.createObjectURL(new Blob([txt], { type: 'text/vtt' }));
      var tr = document.createElement('track'); tr.kind = 'subtitles'; tr.label = label; tr.src = blob; tr.default = true;
      v.appendChild(tr);
      setTimeout(function () { selectSub(v.textTracks.length - 1); }, 200);
      osd('Sottotitoli caricati');
    }
  }
  function selectSub(n) { for (var i = 0; i < v.textTracks.length; i++) v.textTracks[i].mode = i === n ? 'showing' : 'disabled'; }

  /* ---------- Dialoghi ---------- */
  var dlgReturn = null;
  function dialog(title, opts) {
    dlgReturn = document.activeElement;
    $('dlgTitle').textContent = title; var b = $('dlgBody'); b.innerHTML = '';
    if (opts.html) b.innerHTML = opts.html;
    (opts.items || []).forEach(function (it) {
      var bt = document.createElement('button'); bt.className = 'f' + (it.sel ? ' sel' : ''); bt.textContent = it.label;
      bt.onclick = function () { closeDlg(); it.fn(); }; b.appendChild(bt);
    });
    $('dialog').classList.remove('hidden');
    var first = b.querySelector('input,.f'); if (first) first.focus();
  }
  function closeDlg() { $('dialog').classList.add('hidden'); if (dlgReturn) dlgReturn.focus(); }
  function prompt(title, hint, cb) {
    var recent = load('recent', []);
    dialog(title, { html: '<p>' + hint + '</p><input id="dlgIn" class="f" type="text" value="">' });
    var b = $('dlgBody');
    var ok = document.createElement('button'); ok.className = 'f'; ok.textContent = '✔ Apri';
    ok.onclick = function () { var val = $('dlgIn').value; closeDlg(); cb(val); }; b.appendChild(ok);
    if (cb === openUrl) recent.forEach(function (u) {
      var r = document.createElement('button'); r.className = 'f'; r.textContent = '🕘 ' + u;
      r.onclick = function () { closeDlg(); openUrl(u); }; b.appendChild(r);
    });
    $('dlgIn').addEventListener('keydown', function (e) { if (e.keyCode === K.OK) { e.preventDefault(); ok.click(); } });
  }

  /* ---------- Azioni ---------- */
  var A = {
    openFile: function () { browse(null); },
    dlna: function () { dlnaServers(); },
    mediaMenu: function () {
      dialog('Media', { items: [
        { label: '📁 Apri file (USB / disco)…', fn: A.openFile },
        { label: '🖧 Server multimediali in rete (DLNA)…', fn: A.dlna },
        { label: '🌐 Apri flusso di rete (URL)…', fn: A.openUrl },
        { label: '⏹ Stop', fn: A.stop }] });
    },
    openUrl: function () { prompt('Apri flusso di rete', 'URL di un video/audio (MP4, MKV, WebM, MP3, HLS .m3u8, DASH .mpd) o una playlist .m3u/.pls', openUrl); },
    playPause: function () { if (!v.src) return A.openUrl(); v.paused ? v.play() : v.pause(); },
    stop: function () { v.pause(); v.removeAttribute('src'); v.load(); $('splash').classList.remove('hidden'); $('title').textContent = 'Nessun media'; updTime(); },
    next: function () { var j = nextIdx(1); if (j >= 0) playIdx(j); },
    prev: function () { if (v.currentTime > 3) v.currentTime = 0; else { var j = nextIdx(-1); if (j >= 0) playIdx(j); } },
    fullscreen: function () { document.body.classList.toggle('fs'); showUi(); },
    togglePlaylist: function () { var p = $('playlist'); p.classList.toggle('hidden'); if (!p.classList.contains('hidden')) { var f = p.querySelector('li.playing') || p.querySelector('.f'); if (f) f.focus(); } },
    clearPl: function () { state.list = []; state.idx = -1; save('pl', []); renderPl(); },
    loop: function () { state.loop = (state.loop + 1) % 3; save('loop', state.loop); updModes(); osd(['Ripeti: no', 'Ripeti: tutto', 'Ripeti: uno'][state.loop]); },
    shuffle: function () { state.shuffle = !state.shuffle; save('shuf', state.shuffle); updModes(); osd('Casuale: ' + (state.shuffle ? 'sì' : 'no')); },
    mute: function () { v.muted = !v.muted; updVol(); },
    seekbar: function () { A.playPause(); },
    audioMenu: function () {
      var at = v.audioTracks, items = [];
      if (at && at.length) for (var i = 0; i < at.length; i++) (function (i) {
        items.push({ label: 'Traccia ' + (i + 1) + (at[i].language ? ' [' + at[i].language + ']' : '') + (at[i].label ? ' – ' + at[i].label : ''), sel: at[i].enabled,
          fn: function () { for (var j = 0; j < at.length; j++) at[j].enabled = j === i; osd('Audio: traccia ' + (i + 1)); } });
      })(i);
      items.push({ label: v.muted ? 'Riattiva audio' : 'Disattiva audio', fn: A.mute });
      items.push({ label: 'Volume +10%', fn: function () { setVol(v.volume + 0.1); } });
      items.push({ label: 'Volume −10%', fn: function () { setVol(v.volume - 0.1); } });
      dialog('Audio', { items: items });
    },
    videoMenu: function () {
      var modes = [['Adatta (originale)', ''], ['Riempi schermo (stira)', 'fill'], ['Ritaglia / zoom', 'cover']];
      dialog('Video › Rapporto d\'aspetto', { items: modes.map(function (m, i) {
        return { label: m[0], sel: state.aspect === i, fn: function () { state.aspect = i; v.className = m[1]; osd(m[0]); } };
      }).concat([{ label: 'Schermo intero on/off', fn: A.fullscreen }]) });
    },
    subMenu: function () {
      var items = [{ label: 'Disattiva', fn: function () { selectSub(-1); osd('Sottotitoli disattivati'); } }];
      for (var i = 0; i < v.textTracks.length; i++) (function (i) {
        var t = v.textTracks[i];
        items.push({ label: t.label || t.language || ('Traccia ' + (i + 1)), sel: t.mode === 'showing', fn: function () { selectSub(i); } });
      })(i);
      items.push({ label: '+ Carica file sottotitoli (URL .srt/.vtt)…', fn: function () { prompt('Carica sottotitoli', 'URL di un file .srt o .vtt', loadSub); } });
      dialog('Sottotitoli', { items: items });
    },
    speedMenu: function () {
      dialog('Riproduzione › Velocità', { items: state.rates.map(function (r) {
        return { label: r + 'x' + (r === 1 ? ' (normale)' : ''), sel: v.playbackRate === r, fn: function () { v.playbackRate = r; osd('Velocità ' + r + 'x'); } };
      }).concat([{ label: 'Salta a un tempo…', fn: function () { prompt('Salta a', 'Tempo (es. 1:23:45 o 90)', function (s) {
        var t = s.split(':').reduce(function (a, b) { return a * 60 + (+b || 0); }, 0); v.currentTime = t; } ); } }]) });
    },
    help: function () {
      dialog('Telecomando', { html: '<table>' + [
        ['OK', 'Seleziona / Play-Pausa'], ['◀ ▶ (in riproduzione)', 'Indietro / avanti 10 s'], ['▲ ▼ (in riproduzione)', 'Volume'],
        ['⏪ ⏩', 'Indietro / avanti 60 s'], ['CH+ / CH−', 'Elemento successivo / precedente'],
        ['Rosso', 'Apri file / DLNA / URL'], ['Verde', 'Playlist'], ['Giallo', 'Sottotitoli'], ['Blu', 'Tracce audio'],
        ['INFO', 'Mostra controlli'], ['Indietro', 'Chiudi / esci da schermo intero']
      ].map(function (r) { return '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td></tr>'; }).join('') + '</table>',
        items: [{ label: 'Chiudi', fn: function () {} }] });
    }
  };

  function setVol(x) { v.volume = Math.max(0, Math.min(1, x)); v.muted = false; save('vol', v.volume); updVol(); osd('Volume ' + Math.round(v.volume * 100) + '%'); }
  function seekBy(s) { if (!isFinite(v.duration) && !v.seekable.length) return; v.currentTime = Math.max(0, v.currentTime + s); osd((s > 0 ? '+' : '') + s + ' s → ' + fmt(v.currentTime)); showUi(); }

  /* ---------- Aggiornamento UI ---------- */
  function updTime() {
    var d = v.duration, c = v.currentTime || 0, p = isFinite(d) && d ? c / d * 100 : 0;
    $('cur').textContent = v.src ? fmt(c) : '--:--'; $('dur').textContent = isFinite(d) ? fmt(d) : (v.src ? 'LIVE' : '--:--');
    $('prog').style.width = p + '%'; $('knob').style.left = p + '%';
    if (v.buffered.length && isFinite(d)) $('buf').style.width = (v.buffered.end(v.buffered.length - 1) / d * 100) + '%';
  }
  function updVol() { var x = v.muted ? 0 : v.volume; $('volfill').style.width = x * 100 + '%'; $('volpct').textContent = Math.round(x * 100) + '%'; $('muteBtn').textContent = v.muted ? '🔇' : '🔊'; }
  function updModes() { $('loopBtn').classList.toggle('on', state.loop > 0); $('loopBtn').textContent = state.loop === 2 ? '🔂' : '🔁'; $('shufBtn').classList.toggle('on', state.shuffle); }
  function showUi() {
    document.body.classList.add('showui'); clearTimeout(state.uiTimer);
    state.uiTimer = setTimeout(function () { if (!v.paused) document.body.classList.remove('showui'); }, 4000);
  }

  v.addEventListener('timeupdate', updTime); v.addEventListener('durationchange', updTime); v.addEventListener('progress', updTime);
  v.addEventListener('play', function () { $('ppBtn').textContent = '⏸'; });
  v.addEventListener('pause', function () { $('ppBtn').textContent = '▶'; showUi(); });
  v.addEventListener('ended', function () {
    if (state.loop === 2) { v.currentTime = 0; v.play(); return; }
    var j = nextIdx(1); if (j >= 0) playIdx(j); else A.stop();
  });
  v.addEventListener('error', function () {
    var c = v.error ? v.error.code : 0;
    osd(['', 'Interrotto', 'Errore di rete', 'Errore di decodifica', 'Formato non supportato dalla TV'][c] || 'Errore');
  });
  v.addEventListener('waiting', function () { osd('Buffering…'); });

  /* ---------- Navigazione spaziale con telecomando ---------- */
  function focusables() {
    var scope = !$('dialog').classList.contains('hidden') ? $('dialog') : document;
    return Array.prototype.filter.call(scope.querySelectorAll('.f'), function (e) { return e.offsetParent !== null; });
  }
  function move(dir) {
    var cur = document.activeElement, list = focusables();
    if (!list.length) return;
    if (list.indexOf(cur) < 0) return list[0].focus();
    var r = cur.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, best = null, bd = 1e9;
    list.forEach(function (el) {
      if (el === cur) return; var q = el.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2;
      var dx = x - cx, dy = y - cy, ok = { 37: dx < -5, 39: dx > 5, 38: dy < -5, 40: dy > 5 }[dir];
      if (!ok) return; var horiz = dir === 37 || dir === 39;
      var d = horiz ? Math.abs(dx) + Math.abs(dy) * 3 : Math.abs(dy) + Math.abs(dx) * 3;
      if (d < bd) { bd = d; best = el; }
    });
    if (best) { best.focus(); if (best.scrollIntoView) best.scrollIntoView({ block: 'nearest' }); }
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act],li[data-idx]'); if (!t) return;
    if (t.dataset.idx !== undefined) return playIdx(+t.dataset.idx);
    A[t.dataset.act] && A[t.dataset.act]();
  });

  document.addEventListener('keydown', function (e) {
    var k = e.keyCode, dlgOpen = !$('dialog').classList.contains('hidden'), ae = document.activeElement;
    var fs = document.body.classList.contains('fs'), uiHidden = fs && !document.body.classList.contains('showui');
    var plOpen = !$('playlist').classList.contains('hidden');
    if (ae && ae.tagName === 'INPUT' && k !== K.UP && k !== K.DOWN && k !== K.BACK) return;
    switch (k) {
      case K.BACK: case K.ESC:
        e.preventDefault();
        if (dlgOpen) closeDlg(); else if (plOpen) A.togglePlaylist(); else if (fs) A.fullscreen();
        else if (window.webOS && webOS.platformBack) webOS.platformBack(); else window.close();
        return;
      case K.PLAY: v.play(); break;
      case K.PAUSE: v.pause(); break;
      case K.STOP: A.stop(); break;
      case K.FF: seekBy(60); break;
      case K.RW: seekBy(-60); break;
      case K.CH_UP: A.next(); break;
      case K.CH_DOWN: A.prev(); break;
      case K.RED: A.mediaMenu(); break;
      case K.GREEN: A.togglePlaylist(); break;
      case K.YELLOW: A.subMenu(); break;
      case K.BLUE: A.audioMenu(); break;
      case K.INFO: showUi(); break;
      case K.LEFT: case K.RIGHT: case K.UP: case K.DOWN:
        if (uiHidden && !dlgOpen && !plOpen) {
          if (k === K.LEFT) seekBy(-10); else if (k === K.RIGHT) seekBy(10);
          else setVol(v.volume + (k === K.UP ? 0.05 : -0.05));
        } else if (ae && ae.id === 'seek' && (k === K.LEFT || k === K.RIGHT)) seekBy(k === K.LEFT ? -10 : 10);
        else move(k);
        break;
      case K.OK:
        if (uiHidden) { if (!dlgOpen) { A.playPause(); showUi(); } break; }
        if (ae && ae.classList.contains('f')) ae.click(); else A.playPause();
        break;
      default: return;
    }
    e.preventDefault();
  });
  document.addEventListener('mousemove', showUi); // puntatore Magic Remote

  /* ---------- Avvio ---------- */
  v.volume = load('vol', 1); updVol(); updModes(); renderPl(); updTime();
  document.querySelector('#btnrow .f').focus();
  // Avvio con parametri (es. da launch params con "target")
  try { var lp = window.PalmSystem && JSON.parse(PalmSystem.launchParams || '{}'); if (lp && lp.target) openUrl(lp.target); } catch (e) {}
})();
