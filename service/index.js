var Service = require('webos-service');
var fs = require('fs'), path = require('path');
var svc = new Service('com.conemedia.player.service');
var MEDIA = /\.(mkv|mp4|m4v|mov|avi|webm|ts|m2ts|mts|mpg|mpeg|wmv|flv|3gp|mp3|aac|flac|wav|ogg|m4a|opus|wma|m3u|pls|srt|vtt)$/i;
var ROOTS = ['/tmp/usb', '/media/usb', '/mnt/usb', '/media/internal', '/media/multimedia'];
function ok(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }

svc.register('roots', function (msg) {
  var out = [];
  ROOTS.forEach(function (r) {
    if (!ok(r)) return;
    // /tmp/usb/sda/sda1 -> mostra direttamente le partizioni
    try {
      fs.readdirSync(r).forEach(function (d) {
        var p = path.join(r, d);
        if (!ok(p)) return;
        var subs = fs.readdirSync(p).filter(function (s) { return /^sd[a-z]\d+$/.test(s) && ok(path.join(p, s)); });
        if (subs.length) subs.forEach(function (s) { out.push({ name: 'USB ' + d + '/' + s, path: path.join(p, s) }); });
        else out.push({ name: d, path: p });
      });
    } catch (e) {}
  });
  msg.respond({ returnValue: true, roots: out });
});

svc.register('list', function (msg) {
  var dir = msg.payload.path;
  try {
    var items = fs.readdirSync(dir).filter(function (n) { return n[0] !== '.'; }).map(function (n) {
      var p = path.join(dir, n), st; try { st = fs.statSync(p); } catch (e) { return null; }
      if (st.isDirectory()) return { name: n, path: p, dir: true };
      if (MEDIA.test(n)) return { name: n, path: p, dir: false, size: st.size };
      return null;
    }).filter(Boolean).sort(function (a, b) { return (b.dir - a.dir) || a.name.localeCompare(b.name, 'it', { numeric: true }); });
    msg.respond({ returnValue: true, items: items });
  } catch (e) { msg.respond({ returnValue: false, errorText: e.message }); }
});

svc.register('readText', function (msg) { // per sottotitoli e playlist locali
  try { msg.respond({ returnValue: true, text: fs.readFileSync(msg.payload.path, 'utf8') }); }
  catch (e) { msg.respond({ returnValue: false, errorText: e.message }); }
});
