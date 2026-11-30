/* Servizio di Cone Media Player: file locali (USB) e server DLNA/UPnP in LAN.
   Scritto in ES5 per funzionare anche con le vecchie versioni di Node su webOS. */
var Service = require('webos-service');
var fs = require('fs'), path = require('path');
var dgram = require('dgram'), http = require('http'), url = require('url');
var svc = new Service('com.conemedia.player.service');

var MEDIA = /\.(mkv|mp4|m4v|mov|avi|webm|ts|m2ts|mts|mpg|mpeg|wmv|flv|3gp|mp3|aac|flac|wav|ogg|m4a|opus|wma|m3u|pls|srt|vtt)$/i;
var ROOTS = ['/tmp/usb', '/media/usb', '/mnt/usb', '/media/internal', '/media/multimedia', '/mnt/lg/user'];
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }

/* ---------- Periferiche USB ---------- */
function scanRoots() {
  var out = [];
  ROOTS.forEach(function (r) {
    if (!isDir(r)) return;
    try {
      fs.readdirSync(r).forEach(function (d) {
        var p = path.join(r, d);
        if (!isDir(p)) return;
        var subs = [];
        try { subs = fs.readdirSync(p).filter(function (s) { return /^sd[a-z]\d*$/.test(s) && isDir(path.join(p, s)); }); } catch (e) {}
        if (subs.length) subs.forEach(function (s) { out.push({ name: 'USB ' + s, path: path.join(p, s) }); });
        else out.push({ name: d, path: p });
      });
    } catch (e) {}
  });
  return out;
}

svc.register('roots', function (msg) {
  var done = false, found = [], debug = [];
  function finish() {
    if (done) return; done = true;
    var seen = {};
    found = found.concat(scanRoots()).filter(function (x) { if (seen[x.path]) return false; seen[x.path] = 1; return true; });
    msg.respond({ returnValue: true, roots: found, debug: debug });
  }
  // Gestore periferiche di sistema (Physical Device Manager)
  try {
    svc.call('luna://com.webos.service.pdm/getAttachedStorageDeviceList', { subscribe: false }, function (m) {
      var p = m.payload || {};
      debug.push('pdm:' + (p.returnValue ? 'ok' : (p.errorText || 'errore')));
      (p.storageDeviceList || []).forEach(function (dev) {
        (dev.storageDriveList || []).forEach(function (drv) {
          var mp = drv.mountName || drv.mountPath;
          if (mp && isDir(mp)) found.push({ name: (dev.userDefinedName || dev.deviceName || 'USB') + (drv.volumeLabel ? ' – ' + drv.volumeLabel : ''), path: mp });
          else if (mp) debug.push('non accessibile: ' + mp);
        });
      });
      finish();
    });
  } catch (e) { debug.push('pdm exc: ' + e.message); }
  setTimeout(finish, 3000);
});

svc.register('list', function (msg) {
  var dir = msg.payload.path;
  try {
    var items = fs.readdirSync(dir).filter(function (n) { return n[0] !== '.'; }).map(function (n) {
      var p = path.join(dir, n), st; try { st = fs.statSync(p); } catch (e) { return null; }
      if (st.isDirectory()) return { name: n, path: p, dir: true };
      if (MEDIA.test(n)) return { name: n, path: p, dir: false, size: st.size };
      return null;
    }).filter(Boolean).sort(function (a, b) { return (b.dir - a.dir) || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1); });
    msg.respond({ returnValue: true, items: items });
  } catch (e) { msg.respond({ returnValue: false, errorText: e.message }); }
});

svc.register('readText', function (msg) {
  try { msg.respond({ returnValue: true, text: fs.readFileSync(msg.payload.path, 'utf8') }); }
  catch (e) { msg.respond({ returnValue: false, errorText: e.message }); }
});

/* ---------- DLNA / UPnP ---------- */
function httpReq(u, body, headers, cb) {
  var o = url.parse(u), called = false;
  function once(e, d) { if (!called) { called = true; cb(e, d); } }
  var req = http.request({ hostname: o.hostname, port: o.port || 80, path: o.path, method: body ? 'POST' : 'GET', headers: headers || {} }, function (res) {
    var chunks = [];
    res.on('data', function (c) { chunks.push(c); });
    res.on('end', function () { once(null, Buffer.concat(chunks).toString('utf8')); });
  });
  req.on('error', function (e) { once(e); });
  req.setTimeout(6000, function () { req.abort(); once(new Error('timeout')); });
  if (body) req.write(body);
  req.end();
}
function tag(xml, name) { var m = new RegExp('<(?:\\w+:)?' + name + '[^>]*>([\\s\\S]*?)</(?:\\w+:)?' + name + '>', 'i').exec(xml); return m ? m[1].trim() : ''; }
function unesc(s) { return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }

svc.register('dlnaDiscover', function (msg) {
  var locs = {}, servers = [], sock;
  try { sock = dgram.createSocket('udp4'); } catch (e) { return msg.respond({ returnValue: false, errorText: 'UDP non disponibile: ' + e.message }); }
  var search = new Buffer(['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 2',
    'ST: urn:schemas-upnp-org:device:MediaServer:1', '', ''].join('\r\n'));
  sock.on('message', function (m) {
    var l = /LOCATION:\s*(\S+)/i.exec(m.toString()); if (l) locs[l[1]] = 1;
  });
  sock.on('error', function (e) { try { sock.close(); } catch (x) {} msg.respond({ returnValue: false, errorText: 'SSDP: ' + e.message }); });
  sock.bind(0, function () {
    try { sock.setMulticastTTL(4); } catch (e) {}
    for (var i = 0; i < 3; i++) setTimeout(function () { sock.send(search, 0, search.length, 1900, '239.255.255.250'); }, i * 500);
  });
  setTimeout(function () {
    try { sock.close(); } catch (e) {}
    var list = Object.keys(locs), left = list.length;
    if (!left) return msg.respond({ returnValue: true, servers: [] });
    list.forEach(function (loc) {
      httpReq(loc, null, null, function (err, xml) {
        if (!err && xml) {
          var services = xml.split(/<service>/i).slice(1);
          services.forEach(function (s) {
            if (/ContentDirectory/i.test(tag(s, 'serviceType'))) {
              servers.push({ name: unesc(tag(xml, 'friendlyName')) || loc, control: url.resolve(loc, tag(s, 'controlURL')) });
            }
          });
        }
        if (--left === 0) msg.respond({ returnValue: true, servers: servers });
      });
    });
  }, 2500);
});

svc.register('dlnaBrowse', function (msg) {
  var id = msg.payload.id || '0';
  var body = '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
    '<u:Browse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1"><ObjectID>' + id.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</ObjectID>' +
    '<BrowseFlag>BrowseDirectChildren</BrowseFlag><Filter>*</Filter><StartingIndex>0</StartingIndex><RequestedCount>500</RequestedCount><SortCriteria></SortCriteria></u:Browse></s:Body></s:Envelope>';
  httpReq(msg.payload.control, body, {
    'Content-Type': 'text/xml; charset="utf-8"',
    'SOAPACTION': '"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"',
    'Content-Length': Buffer.byteLength(body)
  }, function (err, xml) {
    if (err) return msg.respond({ returnValue: false, errorText: err.message });
    var didl = unesc(tag(xml, 'Result')), items = [];
    var re = /<(container|item)\b([^>]*)>([\s\S]*?)<\/\1>/g, m;
    while ((m = re.exec(didl))) {
      var idm = /\bid="([^"]*)"/.exec(m[2]), title = unesc(tag(m[3], 'title'));
      if (m[1] === 'container') items.push({ dir: true, id: idm ? unesc(idm[1]) : '', name: title });
      else {
        var res = /<res\b([^>]*)>([^<]*)<\/res>/i.exec(m[3]); if (!res) continue;
        var sz = /size="(\d+)"/.exec(res[1]), cls = tag(m[3], 'class');
        items.push({ dir: false, name: title, url: unesc(res[2]).trim(), size: sz ? +sz[1] : 0,
          kind: /audio/i.test(cls) ? 'audio' : /image/i.test(cls) ? 'image' : 'video' });
      }
    }
    msg.respond({ returnValue: true, items: items });
  });
});
