// Sinematik Time - ucretsiz YouTube yukleyici
// plan.json'u okur, videolari onceden yukler, YouTube saati gelince kendisi yayinlar.
var KANAL = 'UCcuSFPS5F7M11pwdtF2eiKA';
var DEPO = 'https://raw.githubusercontent.com/gorkem03082023-collab/sinematik-time/yayin/';
var PARCA = 24 * 1024 * 1024; // 256 KB'nin kati olmali
var UST = 'https://www.googleapis.com/upload/youtube/v3/';

// Bir kez calistirilir: kanali dogrular, 15 dakikalik zamanlayiciyi kurar.
function kur() {
  kanalKontrol_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'yukle') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('yukle').timeBased().everyMinutes(15).create();
  Logger.log('TAMAM: Yukleyici kuruldu.');
}

function kanalKontrol_() {
  var r = YouTube.Channels.list('id,snippet', { mine: true });
  var k = r.items && r.items[0];
  if (!k || k.id !== KANAL) throw new Error('Yanlis kanal: ' + (k ? k.snippet.title : 'kanal yok'));
}

function yukle() {
  var kilit = LockService.getScriptLock();
  if (!kilit.tryLock(1000)) return;
  try {
    var bas = Date.now(), P = PropertiesService.getScriptProperties(), hata = [];
    var c = UrlFetchApp.fetch(DEPO + 'plan.json?t=' + bas, { muteHttpExceptions: true });
    if (c.getResponseCode() === 404) return;
    if (c.getResponseCode() !== 200) throw new Error('plan okunamadi: ' + c.getResponseCode());
    var bekleyen = JSON.parse(c.getContentText()).paylasimlar.filter(function (x) {
      var s = P.getProperty('v:' + x.id) || '', fark = new Date(x.yayin).getTime() - bas;
      return s.indexOf('tamam:') !== 0 && fark < 48 * 3600e3 && fark > -20 * 3600e3;
    });
    if (!bekleyen.length) return;
    kanalKontrol_();
    for (var i = 0; i < bekleyen.length; i++) {
      if (Date.now() - bas > 150e3) break; // kalanlar sonraki turda
      try { tekVideo_(bekleyen[i], P, bas); } catch (e) { hata.push(bekleyen[i].id + ': ' + e.message); }
    }
    if (hata.length) throw new Error(hata.join(' | '));
  } finally { kilit.releaseLock(); }
}

function tekVideo_(x, P, bas) {
  if (!/^[\w-]+\.mp4$/.test(x.dosya) || (x.kapak && !/^[\w-]+\.(png|jpg)$/.test(x.kapak))) throw new Error('dosya adi uygun degil');
  var ad = 'v:' + x.id, url = DEPO + x.dosya, d = JSON.parse(P.getProperty(ad) || 'null');
  var yetki = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  if (!d) {
    var ilk = UrlFetchApp.fetch(url, { headers: { Range: 'bytes=0-0' } });
    var boy = Number(String(baslik_(ilk, 'Content-Range')).split('/')[1]);
    if (!boy) throw new Error('dosya boyu okunamadi');
    var gec = new Date(x.yayin).getTime() <= Date.now() + 60e3;
    var durum = { privacyStatus: gec ? 'public' : 'private', selfDeclaredMadeForKids: false };
    if (!gec) durum.publishAt = new Date(x.yayin).toISOString();
    var r = UrlFetchApp.fetch(UST + 'videos?uploadType=resumable&part=snippet,status', {
      method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true,
      headers: { Authorization: yetki.Authorization, 'X-Upload-Content-Length': String(boy), 'X-Upload-Content-Type': 'video/mp4' },
      payload: JSON.stringify({ snippet: { title: x.baslik, description: x.aciklama, tags: x.etiketler || [], categoryId: x.kategori || '1', defaultLanguage: 'tr', defaultAudioLanguage: 'tr' }, status: durum })
    });
    if (r.getResponseCode() !== 200) throw new Error('baslatilamadi ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300));
    d = { u: baslik_(r, 'Location'), n: boy };
    P.setProperty(ad, JSON.stringify(d)); // yarida kalirsa ayni yuklemeye devam edilir, cift video olmaz
  }
  var id = null, yer = 0;
  var s = koy_(d.u, 'bytes */' + d.n, null, yetki);
  if (s.id) id = s.id; else yer = s.yer;
  while (!id) {
    if (Date.now() - bas > 270e3) return; // sonraki tur kaldigi yerden surer
    var son = Math.min(yer + PARCA, d.n) - 1;
    var b = UrlFetchApp.fetch(url, { headers: { Range: 'bytes=' + yer + '-' + son } }).getContent();
    if (b.length !== son - yer + 1) throw new Error('parca eksik indi');
    s = koy_(d.u, 'bytes ' + yer + '-' + son + '/' + d.n, b, yetki);
    if (s.id) id = s.id;
    else if (s.yer <= yer) throw new Error('yukleme ilerlemedi');
    else yer = s.yer;
  }
  P.setProperty(ad, 'tamam:' + id);
  Logger.log(x.id + ' yuklendi: https://youtu.be/' + id);
  if (x.kapak) {
    var k = UrlFetchApp.fetch(UST + 'thumbnails/set?uploadType=media&videoId=' + id, {
      method: 'post', contentType: /png$/.test(x.kapak) ? 'image/png' : 'image/jpeg', headers: yetki,
      payload: UrlFetchApp.fetch(DEPO + x.kapak).getContent(), muteHttpExceptions: true
    });
    if (k.getResponseCode() !== 200) throw new Error('video yuklendi, kapak eklenemedi: ' + k.getContentText().slice(0, 200));
  }
}

function koy_(u, aralik, veri, yetki) {
  var o = { method: 'put', contentType: 'video/mp4', followRedirects: false, muteHttpExceptions: true,
    headers: { Authorization: yetki.Authorization, 'Content-Range': aralik } };
  if (veri) o.payload = veri;
  var r = UrlFetchApp.fetch(u, o), k = r.getResponseCode();
  if (k === 200 || k === 201) return { id: JSON.parse(r.getContentText()).id };
  if (k === 308) { var m = /(\d+)-(\d+)/.exec(baslik_(r, 'Range') || ''); return { yer: m ? Number(m[2]) + 1 : 0 }; }
  throw new Error('yukleme hatasi ' + k + ' ' + r.getContentText().slice(0, 300));
}

function baslik_(r, ad) {
  var h = r.getHeaders();
  for (var k in h) if (k.toLowerCase() === ad.toLowerCase()) return h[k];
  return null;
}
