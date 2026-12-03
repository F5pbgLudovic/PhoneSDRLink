(function () {
  // Mise en page « ordinateur » et zoom permis : beaucoup de WebSDR (KiwiSDR, OpenWebRX…) s'ajustent à la largeur de l'écran et
  // interdisent le zoom (viewport « device-width » + user-scalable=no) : leurs fenêtres de réglage cachent alors le haut de la page
  // et les boutons + et − n'ont aucun effet. On impose une largeur de 1000 pixels CSS (la page est réduite pour tenir) et le zoom libre.
  if (window.top !== window) return;
  var WANT = 'width=1000, minimum-scale=0.1, maximum-scale=10, user-scalable=yes';
  var apply = function () {
    var head = document.head || document.documentElement;
    if (!head) return;
    var all = document.querySelectorAll('meta[name=viewport]');   // le dernier gagne : on les corrige tous
    if (!all.length) { var n = document.createElement('meta'); n.name = 'viewport'; head.appendChild(n); all = [n]; }
    for (var i = 0; i < all.length; i++) if (all[i].getAttribute('content') !== WANT) all[i].setAttribute('content', WANT);
  };
  apply();
  try { new MutationObserver(apply).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['content'] }); } catch (e) { }
  document.addEventListener('DOMContentLoaded', apply);
})();(function () {
  // La WebView Android n'a pas de reconnaissance vocale : une page qui la demande (UberSDR) faisait tomber le moteur de page.
  try {
    ['SpeechRecognition', 'webkitSpeechRecognition', 'SpeechGrammarList', 'webkitSpeechGrammarList', 'SpeechRecognitionEvent', 'webkitSpeechRecognitionEvent'].forEach(function (n) {
      try { Object.defineProperty(window, n, { value: undefined, configurable: true, writable: true }); } catch (e) { }
    });
  } catch (e) { }
})();
(function () {
  if (window.top !== window || window.__sdrlink) return;
  var L = window.__sdrlink = { last: '', volume: 1, gains: [], ctxs: [] };
  var __post = function (m) { try { PhoneSdr.post(m); } catch (e) { } };

  // Écran éteint puis rallumé : la page ne doit s'apercevoir de rien. La WebView déclare la page « cachée » à l'extinction ;
  // beaucoup de WebSDR coupent alors leur son ou leur connexion et ne repartent pas au réveil. La page voit donc toujours
  // « visible », et les évènements de visibilité ne lui parviennent pas. realHidden() garde le vrai état pour la surveillance.
  var realVis = function () { return 'visible'; };
  try {
    var vd = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    if (vd && vd.get) realVis = function () { return vd.get.call(document); };
    Object.defineProperty(Document.prototype, 'visibilityState', { get: function () { return 'visible'; }, configurable: true });
    Object.defineProperty(Document.prototype, 'webkitVisibilityState', { get: function () { return 'visible'; }, configurable: true });
    Object.defineProperty(Document.prototype, 'hidden', { get: function () { return false; }, configurable: true });
    Object.defineProperty(Document.prototype, 'webkitHidden', { get: function () { return false; }, configurable: true });
    var stopEv = function (e) { e.stopImmediatePropagation(); };
    ['visibilitychange', 'webkitvisibilitychange', 'pagehide', 'freeze'].forEach(function (t) {
      window.addEventListener(t, stopEv, true);
      document.addEventListener(t, stopEv, true);
    });
  } catch (e) { }

  // Mode économie (SET) : les animations de la page (spectre, cascade) ne tournent qu'à environ 20 images par seconde au lieu de 60.
  // Toutes les fonctions rappelées dans une même image partagent le même instant t : la première qui passe ouvre l'image pour les autres.
  // Le son n'en dépend pas. Les identifiants rendus ici sont très grands pour ne pas se confondre avec ceux du navigateur.
  L.eco = !!window.__sdrlinkEco;
  L.setEco = function (on) { L.eco = !!on; };
  // Bouton « Masquer » (1.39) : la page n'est plus peinte (visibility:hidden) et ses animations ne tournent plus qu'à 1 image par seconde ;
  // le son et la connexion continuent. Non mémorisé : l'application le remet à zéro à chaque démarrage.
  L.hide = false;
  L.setHide = function (on) {
    L.hide = !!on;
    var st = document.getElementById('__sdrlinkHide');
    if (L.hide && !st) {
      st = document.createElement('style');
      st.id = '__sdrlinkHide';
      st.textContent = 'html,html *{visibility:hidden !important} html{background:#000 !important}';
      (document.head || document.documentElement).appendChild(st);
    } else if (!L.hide && st) st.parentNode.removeChild(st);
  };
  (function () {
    var raf = window.requestAnimationFrame, caf = window.cancelAnimationFrame, gate = -1e9, seq = 0, live = {};
    if (!raf || !caf) return;
    window.requestAnimationFrame = function (cb) {
      if (!L.eco && !L.hide) return raf.call(window, cb);
      var id = 1e9 + (++seq);
      var step = function (t) {
        if (!(id in live)) return;
        if ((L.eco || L.hide) && t !== gate) {
          if (t - gate < (L.hide ? 1000 : 100)) { live[id] = raf.call(window, step); return; }
          gate = t;
        }
        delete live[id];
        cb(t);
      };
      live[id] = raf.call(window, step);
      return id;
    };
    window.cancelAnimationFrame = function (id) {
      if (id in live) { var r = live[id]; delete live[id]; return caf.call(window, r); }
      return caf.call(window, id);
    };
  })();

  // Son du WebSDR : tout ce que la page envoie vers la sortie audio passe par une entrée commune, puis
  // par le notch automatique et le réducteur de bruit (s'ils sont actifs), puis par le gain réglable (Mute).
  // Installé avant les scripts de la page, donc valable pour tous les types de WebSDR.
  // Les WebSDR demandent la latence minimale (piste audio « rapide » de 8 ms) : le moindre à-coup du processeur, écran éteint
  // ou au lancement d'un REC, donne une saccade. On demande une grande mémoire tampon ('playback') ; la latence ne gêne pas l'écoute.
  ['AudioContext', 'webkitAudioContext'].forEach(function (n) {
    try {
      var O = window[n];
      if (!O || !window.Proxy) return;
      window[n] = new Proxy(O, {
        construct: function (t, a) {
          var o = {}, k;
          if (a[0] && typeof a[0] === 'object') for (k in a[0]) o[k] = a[0][k];
          if (window.__sdrlinkBufMs > 0) o.latencyHint = window.__sdrlinkBufMs / 1000;   // mémoire tampon supplémentaire demandée dans SET (essai)
          else if (o.latencyHint === undefined) o.latencyHint = 'playback';
          return Reflect.construct(t, [o]);
        }
      });
    } catch (e) { }
  });
  if (window.AudioNode && window.AudioDestinationNode) {
    var origConnect = AudioNode.prototype.connect, origDisconnect = AudioNode.prototype.disconnect;
    var master = function (ctx) {
      if (!ctx.__sdrlinkIn) {
        var input = ctx.createGain(), g = ctx.createGain();
        g.gain.value = L.volume * (L.sqShut ? 0 : 1);
        origConnect.call(input, g);
        origConnect.call(g, ctx.destination);
        ctx.__sdrlinkLinks = [[input, g]];
        ctx.__sdrlinkIn = input;
        ctx.__sdrlinkOut = g;
        L.gains.push(g);
        L.ctxs.push(ctx);
        if (L.notchOn) { if (L.notchAlgo === 0) notch(ctx, true); nf(ctx, L.notchAlgo > 0); }
        if (L.dnrOn) { dnr(ctx, L.dnrAlgo === 0); nr(ctx, L.dnrAlgo > 0); }
        if (L.eqOn) eq(ctx);
        if (L.watchOn) watch(ctx);
        if (L.snrOn) snrNode(ctx);
        if (L.fmSqOn) sqNode(ctx);
        if (L.limOn || L.hpOn) outChain(ctx);
      }
      return ctx.__sdrlinkIn;
    };

    // Notch automatique (comme le DNF des Yaesu) : un analyseur repère les raies stables (porteuses, sifflements)
    // et jusqu'à 4 filtres coupe-bande étroits les suivent. Le chant et la parole bougent trop pour être retenus.
    // Seul le haut-parleur est filtré : le câble SDRLINK reçoit le son brut, pour les logiciels de décodage.
    // 8 filtres au maximum ; le niveau 1 (réglage d'origine) en utilise 4. Niveaux 2 à 10 : de plus en plus de filtres, seuil de
    // détection plus bas (raies moins marquées retenues), détection plus rapide, filtres plus larges.
    var NOTCHES = 8, RELEASE = 10;
    var NL_COUNT = [4, 4, 5, 5, 6, 6, 7, 7, 8, 8], NL_ABOVE = [18, 16, 14, 12, 10, 9, 8, 7, 6, 5], NL_HOLD = [6, 6, 5, 5, 4, 4, 3, 3, 3, 2], NL_WIDTH = [40, 48, 56, 64, 72, 80, 90, 100, 110, 120];
    var nAct = 4, HOLD = 6, ABOVE = 18, nWidth = 40;
    var notch = function (ctx, on) {
      var n = ctx.__sdrlinkNotch, input = ctx.__sdrlinkIn, out = ctx.__sdrlinkOut;
      if (!input || !ctx.createBiquadFilter || !ctx.createAnalyser) return;
      if (!n) {
        n = ctx.__sdrlinkNotch = { on: false, an: ctx.createAnalyser(), f: [], slots: [] };
        n.an.fftSize = 4096;
        n.an.smoothingTimeConstant = 0;
        origConnect.call(input, n.an);
        for (var i = 0; i < NOTCHES; i++) {
          var b = ctx.createBiquadFilter();
          b.type = 'notch';
          b.frequency.value = ctx.sampleRate * 0.49;   // au repos : tout en haut du spectre, hors de la bande audio utile
          b.Q.value = 30;
          if (i > 0) origConnect.call(n.f[i - 1], b);
          n.f.push(b);
          n.slots.push({ bin: -1, miss: 0 });
        }
        n.chk = ctx.createAnalyser();   // sonde de santé : un filtre numérique qui sort NaN reste muet pour toujours
        n.chk.fftSize = 32;
        origConnect.call(n.f[NOTCHES - 1], n.chk);
      }
      if (on === n.on) return;
      n.on = on;
      if (!on) for (var j = 0; j < NOTCHES; j++) release(ctx, n, j);
      rewire(ctx);
    };
    // Chaîne : entrée → [notch] → [réducteur de bruit] → gain de sortie. Les liens sont refaits à chaque changement.
    var rewire = function (ctx) {
      var input = ctx.__sdrlinkIn, out = ctx.__sdrlinkOut, n = ctx.__sdrlinkNotch, d = ctx.__sdrlinkDnr, q = ctx.__sdrlinkNr;
      var f = ctx.__sdrlinkNf;
      if (!input) return;
      var links = ctx.__sdrlinkLinks || [];
      for (var i = 0; i < links.length; i++) { try { origDisconnect.call(links[i][0], links[i][1]); } catch (e) { } }
      links = ctx.__sdrlinkLinks = [];
      var prev = input;
      var link = function (a, b) { origConnect.call(a, b); links.push([a, b]); };
      if (n && n.on) { link(prev, n.f[0]); prev = n.f[NOTCHES - 1]; }
      if (f && f.on && f.node) { link(prev, f.node); prev = f.node; }
      if (d && d.on) { link(prev, d.input); prev = d.output; }
      if (q && q.on && q.node) { link(prev, q.node); prev = q.node; }
      var e = ctx.__sdrlinkEq;
      if (e && e.on) { link(prev, e.f[0]); prev = e.f[9]; }
      link(prev, out);
    };

    // Égaliseur 10 bandes (1.34, identique à celui de SDRLink 1.54) : 10 filtres en cloche du navigateur en fin de chaîne,
    // avant le volume ; une bande au-dessus de 45 % de la fréquence d'échantillonnage reste à 0 dB.
    var EQF = [31, 60, 115, 220, 420, 800, 1500, 2800, 5300, 10000];
    L.eqOn = false; L.eqG = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    var eq = function (ctx) {
      var e = ctx.__sdrlinkEq;
      if (!e) {
        if (!L.eqOn || !ctx.__sdrlinkIn || !ctx.createBiquadFilter) return;
        e = ctx.__sdrlinkEq = { on: false, f: [] };
        for (var i = 0; i < 10; i++) {
          var b = ctx.createBiquadFilter();
          b.type = 'peaking'; b.frequency.value = EQF[i]; b.Q.value = 1.41; b.gain.value = 0;
          if (i > 0) origConnect.call(e.f[i - 1], b);
          e.f.push(b);
        }
      }
      for (var j = 0; j < 10; j++) e.f[j].gain.value = EQF[j] < ctx.sampleRate * 0.45 ? +L.eqG[j] || 0 : 0;
      if (e.on !== L.eqOn) { e.on = L.eqOn; rewire(ctx); }
    };
    L.setEq = function (on, g) {
      L.eqOn = !!on;
      if (g && g.length === 10) L.eqG = g.slice();
      for (var i = 0; i < L.ctxs.length; i++) eq(L.ctxs[i]);
    };
    // Réducteur de bruit (DNR) léger : 16 filtres passe-bande en parallèle, chacun avec son gain. Un analyseur mesure le
    // niveau de chaque bande 20 fois par seconde et suit son plancher de bruit ; une bande qui ne dépasse pas ce plancher
    // de plus de 6 dB est atténuée (jusqu'à 14 dB), une bande qui porte un signal passe intacte. Le travail du signal est fait
    // par les filtres du navigateur ; le script ne règle que 16 gains, ce qui reste très léger pour le téléphone.
    var BANDS_N = 16, DNR_LO = 150, DNR_HI = 4500, DNR_OPEN = 6, DNR_MAX = 14, DNR_SLOPE = 2.3;
    // Niveau 1 = réglage d'origine ; niveaux 2 à 10 : une bande est jugée « bruit » plus facilement (seuil jusqu'à 12 dB)
    // et atténuée plus fort (jusqu'à 30 dB).
    var dnr = function (ctx, on) {
      var d = ctx.__sdrlinkDnr;
      if (!ctx.__sdrlinkIn || !ctx.createBiquadFilter || !ctx.createAnalyser) return;
      if (!d) {
        d = ctx.__sdrlinkDnr = { on: false, input: ctx.createGain(), output: ctx.createGain(), an: ctx.createAnalyser(), g: [], fc: [], floor: [], att: [] };
        d.an.fftSize = 1024;
        d.an.smoothingTimeConstant = 0;
        origConnect.call(d.input, d.an);
        for (var i = 0; i < BANDS_N; i++) {
          var f = DNR_LO * Math.pow(DNR_HI / DNR_LO, i / (BANDS_N - 1));
          var b = ctx.createBiquadFilter(), g = ctx.createGain();
          b.type = 'bandpass';
          b.frequency.value = f;
          b.Q.value = 4;
          origConnect.call(d.input, b);
          origConnect.call(b, g);
          origConnect.call(g, d.output);
          d.g.push(g); d.fc.push(f); d.floor.push(NaN); d.att.push(0);
        }
        d.buf = new Float32Array(d.an.frequencyBinCount);
        d.chk = ctx.createAnalyser();
        d.chk.fftSize = 32;
        origConnect.call(d.output, d.chk);
      }
      if (on === d.on) return;
      d.on = on;
      for (var k = 0; k < BANDS_N; k++) { d.floor[k] = NaN; d.att[k] = 0; d.g[k].gain.value = 1; }
      rewire(ctx);
    };
    var dnrStep = function (ctx, d) {
      var hz = ctx.sampleRate / d.an.fftSize, N = d.an.frequencyBinCount, i, k;
      d.an.getFloatFrequencyData(d.buf);
      for (k = 0; k < BANDS_N; k++) {
        var lo = Math.max(1, Math.floor(d.fc[k] / 1.13 / hz)), hi = Math.min(N - 1, Math.max(lo, Math.ceil(d.fc[k] * 1.13 / hz)));
        var sum = 0;
        for (i = lo; i <= hi; i++) sum += Math.pow(10, Math.max(d.buf[i], -160) / 10);
        var lvl = 10 * Math.log(sum / (hi - lo + 1) + 1e-16) / Math.LN10;
        if (lvl < -130) { d.g[k].gain.setTargetAtTime(1, ctx.currentTime, 0.05); continue; }   // silence : rien à faire
        if (isNaN(d.floor[k]) || lvl < d.floor[k]) d.floor[k] = lvl; else d.floor[k] += 0.025;   // remontée lente : 0,5 dB par seconde
        var excess = lvl - d.floor[k];
        var att = excess >= DNR_OPEN ? 0 : Math.min(DNR_MAX, (DNR_OPEN - excess) * DNR_SLOPE);
        d.att[k] += (att - d.att[k]) * 0.5;
        d.g[k].gain.setTargetAtTime(Math.pow(10, -d.att[k] / 20), ctx.currentTime, 0.04);
      }
    };
    // Types de réducteur de bruit (1.30), les mêmes que dans SDRLink : 0 = léger (filtres du navigateur, le DNR d'origine du téléphone),
    // 1 = classique (Wiener), 2 = amélioré (MMSE-LSA), 3 = IA (RNNoise). Les types 1 à 3 passent par le code de nr.js (celui de SDRLink,
    // indices 0 à 2 là-bas) dans un AudioWorklet (pages https) ou, sinon, un ScriptProcessor ; niveau de 1 à 10 pour chacun.
    L.dnrAlgo = 0; L.dnrLvl = 1;
    L.rnnW = function () {
      if (!L.__rnnW || !L.__rnnW.length) {
        try { var b = atob(window.__sdrlinkRnnB64 || ''), u = new Int8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i) << 24 >> 24; L.__rnnW = u; }
        catch (e) { L.__rnnW = new Int8Array(0); }
      }
      return L.__rnnW;
    };
    var nrUrl = null;
    var nrModule = function () {
      if (!nrUrl) {
        var src = SdrlinkDnr.toString() + '\n' + SdrlinkLsa.toString() + '\n' + SdrlinkRnn.toString() + '\n' + SdrlinkNr.toString() +
          '\nregisterProcessor(\'sdrlink-dnr\', class extends AudioWorkletProcessor {\n' +
          ' constructor(o) { super(); var p = o && o.processorOptions || {}, c = this.c = new SdrlinkNr(sampleRate, p.w); c.set(p.algo, p.lvl);\n' +
          '  this.port.onmessage = function (e) { if (e.data && e.data.lvl) c.set(e.data.algo, e.data.lvl); if (e.data && e.data.reset) c.reset(); }; }\n' +
          ' process(inp, out) { var x = inp[0] && inp[0][0], y = out[0] && out[0][0]; if (!x) { if (y) y.fill(0); return true; } this.c.process(x, y); return true; }\n});\n';
        nrUrl = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
      }
      return nrUrl;
    };
    var nrScript = function (ctx, q) {
      var bs = 256;
      while (bs * 2 <= ctx.sampleRate * 0.17 && bs < 8192) bs *= 2;   // 170 ms de marge : la page occupe le fil principal (pages http : pas d'AudioWorklet)
      var sp = ctx.createScriptProcessor(bs, 1, 1), core = new SdrlinkNr(ctx.sampleRate, L.rnnW());
      sp.channelCount = 1;
      sp.channelCountMode = 'explicit';
      core.set(L.dnrAlgo - 1, L.dnrLvl);
      sp.onaudioprocess = function (e) { core.process(e.inputBuffer.getChannelData(0), e.outputBuffer.getChannelData(0)); };
      q.core = core; q.kind = 'script';
      return sp;
    };
    var nr = function (ctx, on) {
      var q = ctx.__sdrlinkNr;
      if (!ctx.__sdrlinkIn) return;
      if (!q) {
        if (!on) return;
        q = ctx.__sdrlinkNr = { on: false, node: null, kind: '' };
        var ready = function (node) { q.node = node; __post("nr|on|" + q.kind + "|" + (L.dnrAlgo - 1) + "|" + L.dnrLvl); if (q.on) rewire(ctx); };
        var fallback = function () { try { if (ctx.createScriptProcessor) ready(nrScript(ctx, q)); } catch (e) { } };
        try {
          if (!ctx.audioWorklet || !window.AudioWorkletNode) throw new Error('no AudioWorklet');
          ctx.audioWorklet.addModule(nrModule()).then(function () {
            var node = new AudioWorkletNode(ctx, 'sdrlink-dnr', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit',
              processorOptions: { w: L.rnnW(), algo: L.dnrAlgo - 1, lvl: L.dnrLvl } });
            q.kind = 'worklet';
            node.port.postMessage({ algo: L.dnrAlgo - 1, lvl: L.dnrLvl });
            ready(node);
          }).catch(fallback);
        } catch (e) { fallback(); }
      }
      if (on === q.on) return;
      q.on = on;
      if (on && q.node) { if (q.kind === 'worklet') q.node.port.postMessage({ reset: 1 }); else if (q.core) q.core.reset(); }
      rewire(ctx);
    };
    L.dnrOn = false;
    L.setDnr = function (on, lvl, algo) {
      L.dnrLvl = Math.max(1, Math.min(10, lvl | 0 || 1));
      L.dnrAlgo = Math.max(0, Math.min(3, algo | 0));
      if (L.dnrAlgo === 3 && L.rnnW().length !== 87503) L.dnrAlgo = 2;   // poids de RNNoise absents : on retombe sur l'amélioré
      var l0 = L.dnrLvl - 1;
      DNR_OPEN = 6 + l0 * 0.67; DNR_MAX = 14 + l0 * 1.8; DNR_SLOPE = 2.3 + l0 * 0.13;
      L.dnrOn = !!on;
      for (var i = 0; i < L.ctxs.length; i++) {
        var c = L.ctxs[i], q = c.__sdrlinkNr;
        if (q && q.node) { if (q.kind === 'worklet') q.node.port.postMessage({ algo: L.dnrAlgo - 1, lvl: L.dnrLvl }); else if (q.core && L.dnrAlgo > 0) q.core.set(L.dnrAlgo - 1, L.dnrLvl); }
        if (L.dnrOn && L.dnrAlgo > 0 || c.__sdrlinkDnr) dnr(c, L.dnrOn && L.dnrAlgo === 0);
        nr(c, L.dnrOn && L.dnrAlgo > 0);
      }
    };
    setInterval(function () {
      if (!L.dnrOn) return;
      for (var i = 0; i < L.ctxs.length; i++) {
        var d = L.ctxs[i].__sdrlinkDnr;
        if (d && d.on && L.ctxs[i].state === 'running') {
          try {
            if (d.chk && (d.tick = (d.tick || 0) + 1) % 10 === 0 && !healthy(d.chk)) { rebuildDnr(L.ctxs[i]); continue; }
            dnrStep(L.ctxs[i], d);
          } catch (e) { }
        }
      }
    }, 50);
    var release = function (ctx, n, i) {
      n.slots[i].bin = -1;
      n.slots[i].placed = false;   // le prochain placement saute directement à la nouvelle fréquence
      n.f[i].frequency.setTargetAtTime(ctx.sampleRate * 0.49, ctx.currentTime, 0.01);
    };
    var analyse = function (ctx, n) {
      var an = n.an, N = an.frequencyBinCount, hz = ctx.sampleRate / an.fftSize;
      if (!n.cur) { n.cur = new Float32Array(N); n.avg = new Float32Array(N); n.cnt = new Float32Array(N); n.first = true; }
      an.getFloatFrequencyData(n.cur);
      var lo = Math.max(2, Math.ceil(150 / hz)), hi = Math.min(N - 3, Math.floor(4000 / hz)), i, v;
      for (i = lo - 1; i <= hi + 1; i++) {
        v = n.cur[i] > -160 ? n.cur[i] : -160;
        n.avg[i] = n.first ? v : 0.6 * n.avg[i] + 0.4 * v;
      }
      n.first = false;
      var sorted = Array.prototype.slice.call(n.avg, lo, hi + 1).sort(function (a, b) { return a - b; });
      var floor = sorted[sorted.length >> 1];
      if (floor < -140) return;   // silence
      // Raie candidate : pic local nettement au-dessus du bruit ; compteur de présence, toléré à un bin près.
      var cnt = new Float32Array(N), peaks = [];
      for (i = lo; i <= hi; i++) {
        if (n.avg[i] > floor + ABOVE && n.avg[i] >= n.avg[i - 1] && n.avg[i] >= n.avg[i + 1]) {
          cnt[i] = Math.max(n.cnt[i - 1], n.cnt[i], n.cnt[i + 1]) + 1;
          if (cnt[i] >= HOLD) peaks.push(i);
        }
      }
      n.cnt = cnt;
      peaks.sort(function (a, b) { return n.avg[b] - n.avg[a]; });
      var used = [];
      for (var s = 0; s < nAct; s++) {
        var sl = n.slots[s];
        if (sl.bin < 0) continue;
        var best = -1;
        for (var p = 0; p < peaks.length; p++) if (Math.abs(peaks[p] - sl.bin) <= 3 && used.indexOf(peaks[p]) < 0) { best = peaks[p]; break; }
        if (best < 0) { if (++sl.miss > RELEASE) release(ctx, n, s); continue; }
        sl.miss = 0;
        used.push(best);
        place(ctx, n, s, best, hz);
      }
      for (var q = 0; q < peaks.length; q++) {
        if (used.indexOf(peaks[q]) >= 0) continue;
        for (var t = 0; t < nAct; t++) {
          if (n.slots[t].bin >= 0) continue;
          used.push(peaks[q]);
          place(ctx, n, t, peaks[q], hz);
          break;
        }
      }
    };
    // Fréquence affinée par interpolation entre bins voisins ; largeur d'environ 40 Hz.
    var place = function (ctx, n, s, bin, hz) {
      var a = n.avg[bin - 1], b = n.avg[bin], c = n.avg[bin + 1], d = a - 2 * b + c;
      var f = (bin + (d !== 0 ? 0.5 * (a - c) / d : 0)) * hz;
      if (!isFinite(f) || f < 60 || f > ctx.sampleRate * 0.45) return;
      n.slots[s].bin = bin;
      n.slots[s].miss = 0;
      n.f[s].frequency.setTargetAtTime(f, ctx.currentTime, n.slots[s].placed ? 0.05 : 0.005);
      n.f[s].Q.value = Math.max(5, f / nWidth);
      n.slots[s].placed = true;
    };
    // Contrôle de santé : la sonde reçoit des NaN quand un filtre est devenu fou ; on le reconstruit alors à neuf.
    var healthy = function (an) {
      var b = new Float32Array(an.fftSize);
      an.getFloatTimeDomainData(b);
      for (var i = 0; i < b.length; i++) if (b[i] !== b[i]) return false;
      return true;
    };
    var rebuildNotch = function (ctx) {
      var old = ctx.__sdrlinkNotch;
      if (!old) return;
      try { origDisconnect.call(ctx.__sdrlinkIn, old.an); } catch (e) { }
      ctx.__sdrlinkNotch = null;
      notch(ctx, true);
    };
    var rebuildDnr = function (ctx) {
      ctx.__sdrlinkDnr = null;
      dnr(ctx, true);
    };    // Types de notch automatique (1.30) : 0 = d'origine (filtres coupe-bande du navigateur), 1 = adaptatif (annulateur de raies
    // NLMS), 2 = spectral (FFT). Les types 1 et 2 passent par le code de nf.js (indices 0 et 1 là-bas), dans un AudioWorklet
    // (pages https) ou, sinon, un ScriptProcessor. Niveau de 1 à 10 pour chacun.
    L.notchAlgo = 0; L.notchLvl = 1;
    var nfUrl = null;
    var nfModule = function () {
      if (!nfUrl) {
        var src = SdrlinkAnf.toString() + '\n' + SdrlinkSpf.toString() + '\n' + SdrlinkNf.toString() +
          '\nregisterProcessor(\'sdrlink-nf\', class extends AudioWorkletProcessor {\n' +
          ' constructor(o) { super(); var p = o && o.processorOptions || {}, c = this.c = new SdrlinkNf(sampleRate); c.set(p.algo, p.lvl);\n' +
          '  this.port.onmessage = function (e) { if (e.data && e.data.lvl) c.set(e.data.algo, e.data.lvl); if (e.data && e.data.reset) c.reset(); }; }\n' +
          ' process(inp, out) { var x = inp[0] && inp[0][0], y = out[0] && out[0][0]; if (!x) { if (y) y.fill(0); return true; } this.c.process(x, y); return true; }\n});\n';
        nfUrl = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
      }
      return nfUrl;
    };
    var nfScript = function (ctx, q) {
      var bs = 256;
      while (bs * 2 <= ctx.sampleRate * 0.17 && bs < 8192) bs *= 2;   // 170 ms de marge : la page occupe le fil principal (pages http : pas d'AudioWorklet)
      var sp = ctx.createScriptProcessor(bs, 1, 1), core = new SdrlinkNf(ctx.sampleRate);
      sp.channelCount = 1;
      sp.channelCountMode = 'explicit';
      core.set(L.notchAlgo - 1, L.notchLvl);
      sp.onaudioprocess = function (e) { core.process(e.inputBuffer.getChannelData(0), e.outputBuffer.getChannelData(0)); };
      q.core = core; q.kind = 'script';
      return sp;
    };
    var nf = function (ctx, on) {
      var q = ctx.__sdrlinkNf;
      if (!ctx.__sdrlinkIn) return;
      if (!q) {
        if (!on) return;
        q = ctx.__sdrlinkNf = { on: false, node: null, kind: '' };
        var ready = function (node) { q.node = node; __post('nf|on|' + q.kind + '|' + (L.notchAlgo - 1) + '|' + L.notchLvl); if (q.on) rewire(ctx); };
        var fallback = function () { try { if (ctx.createScriptProcessor) ready(nfScript(ctx, q)); } catch (e) { } };
        try {
          if (!ctx.audioWorklet || !window.AudioWorkletNode) throw new Error('no AudioWorklet');
          ctx.audioWorklet.addModule(nfModule()).then(function () {
            var node = new AudioWorkletNode(ctx, 'sdrlink-nf', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit',
              processorOptions: { algo: L.notchAlgo - 1, lvl: L.notchLvl } });
            q.kind = 'worklet';
            node.port.postMessage({ algo: L.notchAlgo - 1, lvl: L.notchLvl });
            ready(node);
          }).catch(fallback);
        } catch (e) { fallback(); }
      }
      if (on === q.on) return;
      q.on = on;
      if (on && q.node) { if (q.kind === 'worklet') q.node.port.postMessage({ reset: 1 }); else if (q.core) q.core.reset(); }
      rewire(ctx);
    };
    L.notchOn = false;
    L.setNotch = function (on, lvl, algo) {
      L.notchLvl = Math.max(1, Math.min(10, lvl | 0 || 1));
      L.notchAlgo = Math.max(0, Math.min(2, algo | 0));
      lvl = L.notchLvl - 1;
      var old = nAct;
      nAct = NL_COUNT[lvl]; ABOVE = NL_ABOVE[lvl]; HOLD = NL_HOLD[lvl]; nWidth = NL_WIDTH[lvl];
      if (nAct < old) for (var c = 0; c < L.ctxs.length; c++) { var nn = L.ctxs[c].__sdrlinkNotch; if (nn) for (var j = nAct; j < NOTCHES; j++) release(L.ctxs[c], nn, j); }
      L.notchOn = !!on;
      for (var i = 0; i < L.ctxs.length; i++) {
        var cx = L.ctxs[i], q = cx.__sdrlinkNf;
        if (q && q.node) { if (q.kind === 'worklet') q.node.port.postMessage({ algo: L.notchAlgo - 1, lvl: L.notchLvl }); else if (q.core && L.notchAlgo > 0) q.core.set(L.notchAlgo - 1, L.notchLvl); }
        if (L.notchOn && L.notchAlgo === 0 || cx.__sdrlinkNotch) notch(cx, L.notchOn && L.notchAlgo === 0);
        nf(cx, L.notchOn && L.notchAlgo > 0);
      }
    };
    setInterval(function () {
      if (!L.notchOn) return;
      for (var i = 0; i < L.ctxs.length; i++) {
        var n = L.ctxs[i].__sdrlinkNotch;
        if (n && n.on && L.ctxs[i].state === 'running') {
          try {
            if (n.chk && (n.tick = (n.tick || 0) + 1) % 5 === 0 && !healthy(n.chk)) { rebuildNotch(L.ctxs[i]); continue; }
            analyse(L.ctxs[i], n);
          } catch (e) { }
        }
      }
    }, 100);
    // Surveillance du son (SET : « Réinitialisation automatique WEBSDR ») : un analyseur sur l'entrée commune (avant volume, mute,
    // notch et réducteur de bruit) mesure le niveau chaque seconde ; L.lastSound = dernier instant où la page a produit du son.
    L.watchOn = false;
    L.lastSound = Date.now();
    var watch = function (ctx) {
      if (ctx.__sdrlinkWatch || !ctx.__sdrlinkIn || !ctx.createAnalyser) return;
      var a = ctx.__sdrlinkWatch = ctx.createAnalyser();
      a.fftSize = 2048;
      origConnect.call(ctx.__sdrlinkIn, a);
      a.buf = new Float32Array(a.fftSize);
    };
    L.setWatch = function (on) {
      L.watchOn = !!on;
      L.lastSound = Date.now();
      if (L.watchOn) for (var i = 0; i < L.ctxs.length; i++) watch(L.ctxs[i]);
    };
    setInterval(function () {
      var now = Date.now();
      if (!L.watchOn && !(L.wakeUntil > now)) return;
      var running = false;
      for (var i = 0; i < L.ctxs.length; i++) {
        var c = L.ctxs[i], a = c.__sdrlinkWatch;
        if (!a || c.state !== 'running') continue;
        running = true;
        L.everRan = true;
        try {
          a.getFloatTimeDomainData(a.buf);
          for (var k = 0; k < a.buf.length; k++) if (Math.abs(a.buf[k]) > 0.00005) { L.lastSound = now; if (L.wakeUntil > now) L.wakeHeard = true; break; }
        } catch (e) { }
      }
      if (!L.watchOn) return;
      // Pas de son lancé par la page (jamais démarré) ou page cachée : rien à réinitialiser. Mais un son qui a tourné puis dont
      // le contexte audio est suspendu ou fermé (arrêt par le serveur : « session timed out ») compte comme un son perdu.
      // 1.40 : écran éteint (page « cachée » par Android), la surveillance reste active tant que le contexte audio tourne : un silence
      // total prolongé alors que le contexte « running » est un time-out du serveur et doit relancer le WebSDR. Contexte suspendu par
      // le système écran éteint : on attend le réveil (le garde de réveil de l'application s'en charge).
      if (realVis() === 'hidden' ? !running : (!running && !L.everRan)) L.lastSound = now;
    }, 1000);
    // Rapport signal sur bruit pour « Pause sur signal » du scan : un analyseur léger (FFT de 1024, lu seulement quand le scan le demande,
    // 5 à 7 fois par seconde) sur l'entrée commune. S/N = moyenne du dixième le plus fort des raies de 250 à 2800 Hz moins le
    // niveau médian (le plancher de bruit). Aucun calcul tant que L.snrOn est faux.
    L.snrOn = false;
    var snrNode = function (ctx) {
      if (ctx.__sdrlinkSnr || !ctx.__sdrlinkIn || !ctx.createAnalyser) return;
      var a = ctx.__sdrlinkSnr = ctx.createAnalyser();
      a.fftSize = 1024;
      a.smoothingTimeConstant = 0.85;
      origConnect.call(ctx.__sdrlinkIn, a);
      a.buf = new Float32Array(a.frequencyBinCount);
    };
    L.setSnr = function (on) {
      L.snrOn = !!on;
      for (var i = 0; i < L.ctxs.length; i++) {
        var c = L.ctxs[i];
        if (L.snrOn) snrNode(c);
        else if (c.__sdrlinkSnr) { try { origDisconnect.call(c.__sdrlinkIn, c.__sdrlinkSnr); } catch (e) { } c.__sdrlinkSnr = null; }
      }
    };
    // dB, ou -99 s'il n'y a pas de son qui tourne.
    L.snr = function () {
      var best = -99;
      for (var i = 0; i < L.ctxs.length; i++) {
        var c = L.ctxs[i], a = c.__sdrlinkSnr;
        if (!a || c.state !== 'running') continue;
        try {
          a.getFloatFrequencyData(a.buf);
          var hz = c.sampleRate / a.fftSize, lo = Math.max(1, Math.round(250 / hz)), hi = Math.min(a.buf.length - 1, Math.round(2800 / hz)), v = [];
          for (var k = lo; k <= hi; k++) if (a.buf[k] > -200) v.push(a.buf[k]);
          if (v.length < 8) continue;
          v.sort(function (x, y) { return x - y; });
          var n = Math.max(2, Math.round(v.length / 10)), s = 0;
          for (var j = 0; j < n; j++) s += v[v.length - 1 - j];
          var r = s / n - v[v.length >> 1];
          if (r > best) best = r;
        } catch (e) { }
      }
      return Math.round(best * 10) / 10;
    };

    // Squelch FM (1.37) : un analyseur sur l'entrée commune mesure la qualité du signal FM = niveau moyen de la voix (300 à 2800 Hz)
    // moins niveau moyen du bruit aigu (4 à 8 kHz, ou 2,8 à 4 kHz si la page ne donne rien de plus haut). Un signal FM porteur fait
    // tomber le bruit aigu ; sans signal le souffle monte avec la fréquence. La mesure est ramenée à 0-100 (-10 dB = 0, +30 dB = 100).
    // La page est coupée (gain 0) tant que la mesure reste sous le seuil ; réouverture immédiate, fermeture après 0,3 s sous seuil - 4.
    L.sqLevel = 0;      // 0 = squelch absent
    L.fmSqOn = false;   // analyseur demandé (squelch ou jauge de la fenêtre de réglage)
    L.sqShut = false;
    L.sqMeter = -1;
    var sqLow = 0;   // instant où la mesure est passée sous le seuil (0 = au-dessus)
    var sqNode = function (ctx) {
      if (ctx.__sdrlinkSq || !ctx.__sdrlinkIn || !ctx.createAnalyser) return;
      var a = ctx.__sdrlinkSq = ctx.createAnalyser();
      a.fftSize = 2048;
      a.smoothingTimeConstant = 0.6;
      origConnect.call(ctx.__sdrlinkIn, a);
      a.buf = new Float32Array(a.frequencyBinCount);
    };
    var applyGain = function () {
      var v = L.volume * (L.sqShut ? 0 : 1);
      for (var i = 0; i < L.gains.length; i++) L.gains[i].gain.value = v;
      var media = document.querySelectorAll('audio,video');
      for (var j = 0; j < media.length; j++) media[j].volume = Math.min(1, v);
    };
    L.applyGain = applyGain;
    // lv : 0 = sans squelch, 1 à 100 = seuil ; meter : true pour la jauge de la fenêtre de réglage (analyse même sans squelch).
    L.setSquelch = function (lv, meter) {
      L.sqLevel = Math.max(0, Math.min(100, lv | 0));
      L.fmSqOn = L.sqLevel > 0 || !!meter;
      for (var i = 0; i < L.ctxs.length; i++) {
        var c = L.ctxs[i];
        if (L.fmSqOn) sqNode(c);
        else if (c.__sdrlinkSq) { try { origDisconnect.call(c.__sdrlinkIn, c.__sdrlinkSq); } catch (e) { } c.__sdrlinkSq = null; }
      }
      if (!L.fmSqOn) L.sqMeter = -1;
      if (L.sqLevel === 0 && L.sqShut) { L.sqShut = false; applyGain(); }
    };
    L.sqRead = function () { return L.sqMeter >= 0 ? L.sqMeter + (L.sqShut ? 1000 : 0) : -1; };
    L.sqDiag = 0;
    var sqMeasure = function () {
      var best = -1, diag = 0;
      for (var i = 0; i < L.ctxs.length; i++) {
        var c = L.ctxs[i], a = c.__sdrlinkSq;
        if (!a) { diag = Math.max(diag, 1); continue; }
        if (c.state !== 'running') { diag = Math.max(diag, 2); continue; }
        try {
          a.getFloatFrequencyData(a.buf);
          var hz = c.sampleRate / a.fftSize, n = a.buf.length;
          var avg = function (f1, f2) {
            var lo = Math.max(1, Math.round(f1 / hz)), hi = Math.min(n - 1, Math.round(f2 / hz)), s = 0, m = 0;
            for (var k = lo; k <= hi; k++) if (a.buf[k] > -200) { s += a.buf[k]; m++; }
            return m > 3 ? s / m : null;
          };
          // Limite haute du spectre occupé (la page peut n'envoyer que 4 ou 5 kHz de son) : le bruit aigu est pris juste en dessous.
          var top = 0, pk = -200;
          for (var q = 1; q < n; q++) if (a.buf[q] > pk) pk = a.buf[q];
          for (var q2 = n - 1; q2 > 1; q2--) if (a.buf[q2] > pk - 55) { top = q2; break; }
          var topHz = top * hz, voice, noise;
          if (topHz > 3300) { voice = avg(300, 2800); noise = avg(Math.max(2800, topHz * 0.7), topHz * 0.95); }
          else { voice = avg(300, topHz * 0.55); noise = avg(topHz * 0.75, topHz * 0.97); }   // son étroit : le haut de la bande occupée sert de bruit
          if (voice === null || noise === null) { diag = Math.max(diag, 3); continue; }
          var r = Math.max(0, Math.min(100, (voice - noise + 10) * 2.5));
          if (r > best) best = r;
        } catch (e) { diag = 4; }
      }
      L.sqDiag = L.ctxs.length ? diag : 5;
      return best;
    };
    setInterval(function () {
      if (!L.fmSqOn) return;
      var m = sqMeasure();
      if (m < 0) return;   // pas de son qui tourne : rien ne change
      L.sqMeter = Math.round(m);
      if (L.sqLevel <= 0) return;
      var now = Date.now();
      if (m >= L.sqLevel) { sqLow = 0; if (L.sqShut) { L.sqShut = false; applyGain(); } }
      else if (m < L.sqLevel - 10) { if (!sqLow) sqLow = now; if (now - sqLow >= 300 && !L.sqShut) { L.sqShut = true; applyGain(); } }
    }, 60);
    // Limiteur de niveau (1.38) : entre le gain (volume, muet) et la sortie. Un compresseur très raide (rapport 20:1, genou nul)
    // ramène les pointes sous le seuil au lieu de laisser le casque Bluetooth ou le traitement du téléphone les écrêter (coupures
    // sur les signaux forts). Le gain de rattrapage automatique du compresseur est annulé : le son faible ne change pas de niveau.
    // Filtre passe-haut 50 Hz (1.39) : rien d'utile sous 50 Hz en radio ; ces graves (souffle, ronflement, continu) prennent de la marge
    // avant le limiteur et du débit au casque Bluetooth. Quatre pôles (2 x Butterworth). Seul le son écouté est filtré, pas celui des décodeurs.
    L.limOn = false; L.limThr = -10; L.limRel = 200; L.hpOn = true;
    var limSet = function (ctx) {
      var o = ctx.__sdrlinkOutN;
      if (!o || !o.c) return;
      var thr = Math.max(-40, Math.min(-1, L.limThr));
      o.c.threshold.value = thr;
      o.c.knee.value = 0;
      o.c.ratio.value = 20;
      o.c.attack.value = 0.002;
      o.c.release.value = Math.max(0.02, Math.min(2, L.limRel / 1000));
      // gain de rattrapage du compresseur : (1 / gain pleine échelle) puissance 0,6 ; on applique son inverse
      var full = Math.pow(10, (thr + (0 - thr) / 20) / 20);
      o.k.gain.value = Math.pow(full, 0.6);
    };
    // Chaîne de sortie : gain (volume, muet) > passe-haut 50 Hz > limiteur > sortie. Refaite à chaque changement de réglage.
    var outChain = function (ctx) {
      var g = ctx.__sdrlinkOut;
      if (!g) return;
      var o = ctx.__sdrlinkOutN || (ctx.__sdrlinkOutN = {}), tail = g;
      try { origDisconnect.call(g); } catch (e) { }
      ['h1', 'h2', 'c', 'k'].forEach(function (n) { if (o[n]) { try { origDisconnect.call(o[n]); } catch (e) { } } });
      if (L.hpOn && ctx.createBiquadFilter) {
        if (!o.h1) {
          o.h1 = ctx.createBiquadFilter(); o.h1.type = 'highpass'; o.h1.frequency.value = 50; o.h1.Q.value = 0.5412;
          o.h2 = ctx.createBiquadFilter(); o.h2.type = 'highpass'; o.h2.frequency.value = 50; o.h2.Q.value = 1.3066;
        }
        origConnect.call(tail, o.h1); origConnect.call(o.h1, o.h2); tail = o.h2;
      }
      if (L.limOn && ctx.createDynamicsCompressor) {
        if (!o.c) { o.c = ctx.createDynamicsCompressor(); o.k = ctx.createGain(); }
        limSet(ctx);
        origConnect.call(tail, o.c); origConnect.call(o.c, o.k); tail = o.k;
      }
      origConnect.call(tail, ctx.destination);
    };
    L.setLimiter = function (on, thr, rel, hp) {
      L.limOn = !!on; L.limThr = thr | 0; L.limRel = rel | 0; L.hpOn = hp !== false;
      for (var i = 0; i < L.ctxs.length; i++) outChain(L.ctxs[i]);
    };

    // Écoute de contrôle (1.39, diagnostic) : compte les coupures du son (trous de silence numérique de 8 ms ou plus) à l'entrée de la chaîne
    // (son de la page) et à la sortie (après volume), et les blocages du fil principal de la page (minuterie en retard de plus de 100 ms).
    // Résumé dans le journal diag.log toutes les 30 s. Entrée coupée = coupure venant de la page (réseau, décodage) ; sortie seule = notre chaîne.
    L.monOn = false;
    var mon = { cin: 0, cout: 0, st: 0, mx: 0, last: 0, fin: 0, fout: 0, t0: 0, polls: 0 };
    var monRun = function (a, buf) {
      a.getFloatTimeDomainData(buf);
      var run = 0, best = 0, k, peak = 0;
      for (k = 0; k < buf.length; k++) {
        var v = buf[k];
        if (v < 1e-7 && v > -1e-7) { run++; if (run > best) best = run; } else { run = 0; if (v > peak) peak = v; else if (-v > peak) peak = -v; }
      }
      return { run: best, peak: peak };
    };
    L.setMonitor = function (on) {
      L.monOn = !!on;
      for (var i = 0; i < L.ctxs.length; i++) {
        var c = L.ctxs[i];
        if (L.monOn && c.createAnalyser && c.__sdrlinkIn && c.__sdrlinkOut) {
          if (!c.__sdrlinkMon) {
            var ai = c.createAnalyser(), ao = c.createAnalyser();
            ai.fftSize = ao.fftSize = 4096;
            origConnect.call(c.__sdrlinkIn, ai); origConnect.call(c.__sdrlinkOut, ao);
            c.__sdrlinkMon = { ai: ai, ao: ao, bi: new Float32Array(4096), bo: new Float32Array(4096) };
          }
        } else if (!L.monOn && c.__sdrlinkMon) {
          try { origDisconnect.call(c.__sdrlinkIn, c.__sdrlinkMon.ai); origDisconnect.call(c.__sdrlinkOut, c.__sdrlinkMon.ao); } catch (e) { }
          c.__sdrlinkMon = null;
        }
      }
      mon.last = 0; mon.t0 = 0;
    };
    setInterval(function () {
      if (!L.monOn) return;
      var now = performance.now();
      if (mon.last && now - mon.last - 60 > 100) { mon.st++; mon.mx = Math.max(mon.mx, Math.round(now - mon.last - 60)); }
      mon.last = now;
      if (!mon.t0) mon.t0 = now;
      for (var i = 0; i < L.ctxs.length; i++) {
        var c = L.ctxs[i], m = c.__sdrlinkMon;
        if (!m || c.state !== 'running') continue;
        var minRun = Math.round(c.sampleRate * 0.008);
        var ri = monRun(m.ai, m.bi);
        if (ri.peak < 1e-6 && ri.run > 3000) continue;   // page muette (silence complet) : pas une coupure
        mon.polls++;
        if (ri.run >= minRun && ri.peak > 1e-6 && now - mon.fin > 120) { mon.cin++; mon.fin = now; }
        if (L.volume > 0 && !L.sqShut) {
          var ro = monRun(m.ao, m.bo);
          if (ro.run >= minRun && ro.peak > 1e-6 && now - mon.fout > 120) { mon.cout++; mon.fout = now; }
        }
      }
      if (now - mon.t0 >= 30000) {
        __post('mon|Écoute : ' + Math.round((now - mon.t0) / 1000) + ' s, coupures page ' + mon.cin + ', coupures sortie ' + mon.cout + ', blocages fil principal ' + mon.st + ' (max ' + mon.mx + ' ms)');
        mon.cin = mon.cout = mon.st = mon.mx = 0; mon.t0 = now;
      }
    }, 60);

    // Réveil de l'écran : les contextes audio suspendus repartent, et pendant 'secs' secondes on écoute si le son revient.
    L.wake = function (secs) {
      L.wakeUntil = Date.now() + (secs || 8) * 1000;
      L.wakeHeard = false;
      for (var i = 0; i < L.ctxs.length; i++) {
        var c = L.ctxs[i];
        watch(c);
        try { if (c.state === 'suspended' && c.resume) c.resume(); } catch (e) { }
      }
    };
    // Après le réveil : 1 = le son est revenu ; 0 = aucun son (et rien ne le coupe volontairement) ; -1 = rien à juger.
    L.wakeState = function () {
      if (L.wakeHeard) return 1;
      if (!L.ctxs.length) return -1;
      return pageMuted() ? -1 : 0;
    };
    var pageMuted = function () {
      try {
        var k = detect(), el = null;
        if (k === 'websdr') el = document.getElementById('volumecontrol2');
        else if (k === 'owrx' || k === 'owrx+') el = document.getElementById('openwebrx-panel-volume');
        else if (k === 'kiwi') el = document.querySelector('input.id-input-volume');
        else if (k === 'phantom') el = L.phantomVolume();
        if (el && parseFloat(el.value) <= parseFloat(el.min || 0)) return true;
        var m = document.querySelectorAll('[id*=mute i],[class*=mute i],[name*=mute i],[aria-label*=mute i],[title*=mute i]');
        for (var i = 0; i < m.length; i++) {
          var e2 = m[i], cls = String(e2.className && e2.className.baseVal !== undefined ? e2.className.baseVal : e2.className);
          if (e2.checked === true || e2.getAttribute('aria-pressed') === 'true' || /(^|[\s_-])(muted|active|on|pressed|selected|checked)([\s_-]|$)/i.test(cls)) return true;
        }
      } catch (e) { }
      return false;
    };
    // Durée (ms) sans son ; -2 si le curseur de volume de la page est à zéro (réglage de l'opérateur) ; -1 si rien à surveiller.
    L.silentMs = function () {
      if (!L.watchOn) return -1;
      try {
        var k = detect(), el = null;
        if (k === 'websdr') el = document.getElementById('volumecontrol2');
        else if (k === 'owrx' || k === 'owrx+') el = document.getElementById('openwebrx-panel-volume');
        else if (k === 'kiwi') el = document.querySelector('input.id-input-volume');
        else if (k === 'phantom') el = L.phantomVolume();
        if (el && parseFloat(el.value) <= parseFloat(el.min || 0)) return -2;
        // Bouton « mute » de la page enfoncé par l'opérateur (case cochée, bouton actif) : pas de perte de son.
        var m = document.querySelectorAll('[id*=mute i],[class*=mute i],[name*=mute i],[aria-label*=mute i],[title*=mute i]');
        for (var i = 0; i < m.length; i++) {
          var e2 = m[i], cls = String(e2.className && e2.className.baseVal !== undefined ? e2.className.baseVal : e2.className);
          if (e2.checked === true || e2.getAttribute('aria-pressed') === 'true' || /(^|[\s_-])(muted|active|on|pressed|selected|checked)([\s_-]|$)/i.test(cls)) return -2;
        }
      } catch (e) { }
      return Date.now() - L.lastSound;
    };
    AudioNode.prototype.connect = function (dest) {
      if (dest instanceof AudioDestinationNode) arguments[0] = master(dest.context);
      return origConnect.apply(this, arguments);
    };
    AudioNode.prototype.disconnect = function (dest) {
      if (dest instanceof AudioDestinationNode && dest.context.__sdrlinkIn) arguments[0] = dest.context.__sdrlinkIn;
      return origDisconnect.apply(this, arguments);
    };
  }
  // v : 0 à 1. Agit aussi sur les éléments <audio>/<video> éventuels.
  L.setVolume = function (v) {
    L.volume = v;
    if (L.applyGain) { L.applyGain(); return; }
    for (var i = 0; i < L.gains.length; i++) L.gains[i].gain.value = v;
    var media = document.querySelectorAll('audio,video');
    for (var j = 0; j < media.length; j++) media[j].volume = Math.min(1, v);
  };

  // Volume propre à la page, suivant le volume du téléphone : f de 0 à 1 (1 = curseur au maximum).
  L.pageVol = 1;
  L.setPageVolume = function (f) {
    L.pageVol = f;
    var k = detect();
    var setv = function (el, v) {
      try { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); } catch (e) { el.value = v; }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    var slide = function (el) { if (el) { var lo = parseFloat(el.min), hi = parseFloat(el.max); setv(el, String(lo + f * (hi - lo))); } };
    try {
      if (k === 'websdr') slide(document.getElementById('volumecontrol2'));
      else if (k === 'owrx' || k === 'owrx+') slide(document.getElementById('openwebrx-panel-volume'));
      else if (k === 'kiwi') slide(document.querySelector('input.id-input-volume'));
      else if (k === 'phantom') slide(L.phantomVolume());
      else if (k === 'ubersdr') UberSDR.command('volume', { volume: f }).catch(function () { });
    } catch (e) { }
    var media = document.querySelectorAll('audio,video');
    for (var j = 0; j < media.length; j++) media[j].volume = 1;
  };  // PhantomSDR : le curseur de volume est le premier « glass-slider » de 0 à 100.
  L.phantomVolume = function () {
    var s = document.querySelectorAll('input.glass-slider');
    for (var i = 0; i < s.length; i++) if (s[i].min === '0' && s[i].max === '100') return s[i];
    return null;
  };
  // Enregistrement MP3 : le son brut de la page (avant volume, muet, notch et réducteur de bruit) est copié par un
  // ScriptProcessor vers un encodeur lamejs (dans un Worker si la page le permet), qui renvoie le MP3 par morceaux en base64.
  L.rec = null;
  L.recStart = function (lameSrc, kbps, rate) {
    var ctx = null, i;
    for (i = 0; i < L.ctxs.length; i++) if (L.ctxs[i].state === 'running') { ctx = L.ctxs[i]; break; }
    if (!ctx || !ctx.createScriptProcessor) { __post('rec|err|noaudio'); return; }
    var er = rate > 0 ? rate : ctx.sampleRate;   // cadence du fichier : celle du premier morceau si le REC continue sur une autre page
    var r = { ctx: ctx, worker: null, enc: null, sp: null };
    var send = function (bytes) {
      var s = '';
      for (var j = 0; j < bytes.length; j += 8192) s += String.fromCharCode.apply(null, bytes.subarray(j, j + 8192));
      __post('mp3|' + btoa(s));
    };
    r.send = send;
    try {
      var src = lameSrc + ';\nvar enc=null;self.onmessage=function(e){var d=e.data;if(d.init){enc=new lamejs.Mp3Encoder(1,d.rate,d.kbps);return;}' +
        'if(d.stop){self.postMessage({mp3:enc.flush(),end:true});return;}var o=enc.encodeBuffer(new Int16Array(d));if(o.length)self.postMessage({mp3:o});};';
      r.worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'application/javascript' })));
      r.worker.onmessage = function (e) {
        if (e.data.mp3 && e.data.mp3.length) send(new Uint8Array(e.data.mp3.buffer));
        if (e.data.end) { __post('mp3end'); r.worker.terminate(); }
      };
      r.worker.onerror = function () { __post('rec|err|worker'); };
      r.worker.postMessage({ init: true, rate: er, kbps: kbps });
    } catch (e) {
      r.worker = null;
      try { (0, eval)(lameSrc); r.enc = new lamejs.Mp3Encoder(1, er, kbps); } catch (e2) { __post('rec|err|encoder'); return; }
    }
    var sp = r.sp = ctx.createScriptProcessor(16384, 1, 1), silent = ctx.createGain();
    sp.channelCount = 1;
    sp.channelCountMode = 'explicit';
    silent.gain.value = 0;
    origConnect.call(ctx.__sdrlinkIn, sp);
    origConnect.call(sp, silent);
    origConnect.call(silent, ctx.destination);   // un ScriptProcessor ne tourne que s'il est relié à la sortie
    r.silent = silent;
    r.er = er;
    r.vq = [];
    r.vpos = 0;
    sp.onaudioprocess = function (e) {
      var d = e.inputBuffer.getChannelData(0), n = d.length, j, q;
      if (er !== ctx.sampleRate) n = Math.round(d.length * er / ctx.sampleRate);   // rééchantillonnage (échantillon le plus proche)
      var p = new Int16Array(n);
      if (L.voiceOn) {
        // FreeDV : on enregistre la parole décodée (16 kHz, envoyée par SDRLink) et non la modulation numérique du WebSDR ;
        // le silence comble les trous pour que le fichier garde la durée réelle
        var vq = r.vq, step = 16000 / er, pos = r.vpos, i0;
        if (vq.length > 24000) { vq.splice(0, vq.length - 8000); pos = 0; }   // trop de retard accumulé : on le rattrape
        for (j = 0; j < n; j++) {
          i0 = Math.floor(pos);
          if (i0 + 1 >= vq.length) break;
          p[j] = vq[i0] + (vq[i0 + 1] - vq[i0]) * (pos - i0);
          pos += step;
        }
        i0 = Math.min(Math.floor(pos), vq.length);
        vq.splice(0, i0);
        r.vpos = pos - i0;
        if (r.worker) r.worker.postMessage(p.buffer, [p.buffer]);
        else { var o2 = r.enc.encodeBuffer(p); if (o2.length) send(new Uint8Array(o2.buffer)); }
        return;
      }
      for (j = 0; j < n; j++) {
        q = er === ctx.sampleRate ? d[j] : d[Math.min(d.length - 1, Math.floor(j * ctx.sampleRate / er))];
        p[j] = Math.max(-1, Math.min(1, q)) * 32767 | 0;
      }
      if (r.worker) r.worker.postMessage(p.buffer, [p.buffer]);
      else { var o = r.enc.encodeBuffer(p); if (o.length) send(new Uint8Array(o.buffer)); }
    };
    L.rec = r;
    __post('rec|ok|' + ctx.sampleRate);
  };
  L.voiceOn = false;
  L.recVoice = function (on) { L.voiceOn = !!on; if (L.rec && !on) { L.rec.vq.length = 0; L.rec.vpos = 0; } };
  L.recPcm = function (b64) {
    var r = L.rec;
    if (!r || !L.voiceOn) return;
    var s = atob(b64), n = s.length >> 1, i;
    for (i = 0; i < n; i++) { var v = s.charCodeAt(2 * i) | (s.charCodeAt(2 * i + 1) << 8); r.vq.push(v > 32767 ? v - 65536 : v); }
  };
  L.recStop = function () {
    var r = L.rec;
    if (!r) { __post('mp3end'); return; }
    L.rec = null;
    try { r.sp.onaudioprocess = null; origDisconnect.call(r.sp); } catch (e) { }
    try { origDisconnect.call(r.ctx.__sdrlinkIn, r.sp); } catch (e) { }
    try { origDisconnect.call(r.silent); } catch (e) { }
    if (r.worker) r.worker.postMessage({ stop: true });
    else { var f = r.enc.flush(); if (f.length) r.send(new Uint8Array(f.buffer)); __post('mp3end'); }
  };
  function ctx_of(r) { return r.ctx.__sdrlinkIn; }
  // Décodeurs numériques (FT8, FreeDV RADE) : le son brut de la page (avant volume, muet, notch et réducteur de bruit) est
  // ramené à `rate` Hz (moyenne par intervalle, qui fait aussi office de filtre) puis envoyé en base64 (16 bits petit-boutiste).
  L.dec = null;
  L.decStart = function (rate, hq) {
    L.decStop();
    var ctx = null, i;
    for (i = 0; i < L.ctxs.length; i++) if (L.ctxs[i].state === 'running') { ctx = L.ctxs[i]; break; }
    if (!ctx || !ctx.createScriptProcessor || !ctx.__sdrlinkIn) { __post('dec|err|noaudio'); return; }
    var r = { ctx: ctx }, sp = r.sp = ctx.createScriptProcessor(8192, 1, 1), silent = r.silent = ctx.createGain();
    var ratio = ctx.sampleRate / rate, phase = 0, acc = 0, cnt = 0;
    sp.channelCount = 1;
    sp.channelCountMode = 'explicit';
    silent.gain.value = 0;
    origConnect.call(ctx.__sdrlinkIn, sp);
    origConnect.call(sp, silent);
    origConnect.call(silent, ctx.destination);
    // FreeDV (1.35, comme SDRLink 1.56) : vrai filtre passe-bas (sinc fenêtré de Blackman, coupure 0,45 × 8000 Hz, 64 points par
    // échantillon de sortie) puis interpolation de Catmull-Rom, à la place de la moyenne par intervalle qui déforme le signal.
    var hqf = null, hist = new Float32Array(0), base = 0, tn = 0, hh = 0;
    if (hq && rate === 8000 && ctx.sampleRate !== 8000) {
      var nt = Math.min(511, Math.round(ratio * 64) | 1), fc = Math.min(0.45 * rate, 0.375 * ctx.sampleRate) / ctx.sampleRate, sm = 0, k;
      hqf = new Float32Array(nt); hh = (nt - 1) >> 1;
      for (k = 0; k < nt; k++) {
        var xx = k - hh, sc = xx === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * xx) / (Math.PI * xx);
        hqf[k] = sc * (0.42 - 0.5 * Math.cos(2 * Math.PI * k / (nt - 1)) + 0.08 * Math.cos(4 * Math.PI * k / (nt - 1)));
        sm += hqf[k];
      }
      for (k = 0; k < nt; k++) hqf[k] /= sm;
    }
    sp.onaudioprocess = function (e) {
      var d = e.inputBuffer.getChannelData(0), out = new Int16Array(Math.ceil(d.length / ratio) + 2), n = 0, j, v;
      if (hqf) {
        var b = new Float32Array(hist.length + d.length), nb = b.length, ff = function (i) {   // sortie filtrée à l'échantillon absolu i
          var y = 0, a = i - hh - base, m;
          for (m = 0; m < hqf.length; m++) y += hqf[m] * b[a + m];
          return y;
        };
        b.set(hist, 0); b.set(d, hist.length);
        while (true) {
          var i0 = Math.floor(tn), fr = tn - i0;
          if (i0 + 2 + hh >= base + nb) break;
          if (i0 - 1 - hh < base) { if (base === 0 && i0 - 1 - hh < 0) { tn = hh + 1; continue; } break; }
          var p0 = ff(i0 - 1), p1 = ff(i0), p2 = ff(i0 + 1), p3 = ff(i0 + 2);
          v = p1 + 0.5 * fr * (p2 - p0 + fr * (2 * p0 - 5 * p1 + 4 * p2 - p3 + fr * (3 * (p1 - p2) + p3 - p0)));
          out[n++] = Math.max(-1, Math.min(1, v)) * 32767 | 0;
          tn += ratio;
        }
        var keep = Math.max(0, Math.min(nb, Math.floor(tn) - 1 - hh - base));
        hist = b.slice(keep); base += keep;
        if (!n) return;
        var by = new Uint8Array(out.buffer, 0, n * 2), sx = '';
        for (j = 0; j < by.length; j += 8192) sx += String.fromCharCode.apply(null, by.subarray(j, j + 8192));
        __post('dec|d|' + btoa(sx));
        return;
      }
      for (j = 0; j < d.length; j++) {
        acc += d[j]; cnt++; phase++;
        if (phase >= ratio) {
          phase -= ratio;
          v = acc / cnt; acc = 0; cnt = 0;
          out[n++] = Math.max(-1, Math.min(1, v)) * 32767 | 0;
        }
      }
      if (!n) return;
      var bytes = new Uint8Array(out.buffer, 0, n * 2), s = '';
      for (j = 0; j < bytes.length; j += 8192) s += String.fromCharCode.apply(null, bytes.subarray(j, j + 8192));
      __post('dec|d|' + btoa(s));
    };
    L.dec = r;
    __post('dec|ok|' + ctx.sampleRate);
  };
  L.decStop = function () {
    var r = L.dec;
    if (!r) return;
    L.dec = null;
    try { r.sp.onaudioprocess = null; origDisconnect.call(r.sp); origDisconnect.call(ctx_of(r), r.sp); } catch (e) { }
    try { origDisconnect.call(r.silent); } catch (e) { }
  };
  // Traduction de la parole (1.36) : même prise de son brut que les décodeurs (avant volume, muet et filtres), ramené à 16 kHz
  // (moyenne par intervalle) et envoyé en base64 (16 bits petit-boutiste) sous « tr|d| ». Indépendant de L.dec : les deux peuvent tourner ensemble.
  L.tr = null;
  L.trStart = function () {
    L.trStop();
    var ctx = null, i;
    for (i = 0; i < L.ctxs.length; i++) if (L.ctxs[i].state === 'running') { ctx = L.ctxs[i]; break; }
    if (!ctx || !ctx.createScriptProcessor || !ctx.__sdrlinkIn) { __post('tr|err|noaudio'); return; }
    var r = { ctx: ctx }, sp = r.sp = ctx.createScriptProcessor(8192, 1, 1), silent = r.silent = ctx.createGain();
    var ratio = ctx.sampleRate / 16000, phase = 0, acc = 0, cnt = 0;
    sp.channelCount = 1;
    sp.channelCountMode = 'explicit';
    silent.gain.value = 0;
    origConnect.call(ctx.__sdrlinkIn, sp);
    origConnect.call(sp, silent);
    origConnect.call(silent, ctx.destination);
    sp.onaudioprocess = function (e) {
      var d = e.inputBuffer.getChannelData(0), out = new Int16Array(Math.ceil(d.length / ratio) + 2), n = 0, j, v;
      for (j = 0; j < d.length; j++) {
        acc += d[j]; cnt++; phase++;
        if (phase >= ratio) { phase -= ratio; v = acc / cnt; acc = 0; cnt = 0; out[n++] = Math.max(-1, Math.min(1, v)) * 32767 | 0; }
      }
      if (!n) return;
      var bytes = new Uint8Array(out.buffer, 0, n * 2), s = '';
      for (j = 0; j < bytes.length; j += 8192) s += String.fromCharCode.apply(null, bytes.subarray(j, j + 8192));
      __post('tr|d|' + btoa(s));
    };
    L.tr = r;
    __post('tr|ok|' + ctx.sampleRate);
  };
  L.trStop = function () {
    var r = L.tr;
    if (!r) return;
    L.tr = null;
    try { r.sp.onaudioprocess = null; origDisconnect.call(r.sp); origDisconnect.call(ctx_of(r), r.sp); } catch (e) { }
    try { origDisconnect.call(r.silent); } catch (e) { }
  };
  // Zoom du spectre : la largeur de la cascade affichée est ramenée à une échelle fixe sur l'écran (kHzParMm : 1 = 3 kHz de
  // spectre pour 3 mm de téléphone). Les WebSDR zooment par paliers (puissances de 2 ou presque) : on prend le palier le plus
  // proche. webPx = largeur de la WebView en pixels, xdpi = pixels par pouce de l'écran.
  L.zoomTimer = 0;
  L.spectrumZoom = function (webPx, xdpi, kHzPerMm) {
    clearTimeout(L.zoomTimer);
    clearTimeout(L.zoomHold); L.zoomHold = 0;   // zoom voulu : la garde de fréquence n'a plus rien à remettre
    var k = detect();
    var cssPerPx = (window.visualViewport && visualViewport.width) ? visualViewport.width / webPx : 1;   // pixels CSS par pixel écran
    var mmPerCss = 25.4 / xdpi / cssPerPx;
    var wf = function () {   // la plus large cascade visible, en pixels CSS
      var best = null, c = document.querySelectorAll('canvas'), i, w;
      for (i = 0; i < c.length; i++) {
        w = c[i].getBoundingClientRect().width;
        if (w > 100 && (!best || w > best.w)) best = { el: c[i], w: w };
      }
      return best;
    };
    var log2 = function (x) { return Math.log(x) / Math.LN2; };
    try {
      if (k === 'websdr') {
        // khzperpixel : kHz par pixel de la cascade ; wfset(0) zoome d'un palier, wfset(1) dézoome.
        var cv = document.querySelector('canvas[id^=wf]') || (wf() && wf().el), tries = 0, last = -1;
        var step = function () {
          var w = cv.getBoundingClientRect().width, desired = w * mmPerCss * kHzPerMm, span = khzperpixel * cv.width, r = log2(span / desired);
          if (Math.abs(r) < 0.5 || tries++ > 16 || khzperpixel === last) return;
          last = khzperpixel;
          wfset(r > 0 ? 0 : 1);
          L.zoomTimer = setTimeout(step, 900);
        };
        step();
      } else if (k === 'kiwi') {
        var w1 = wf(); if (!w1) return;
        var desired1 = w1.w * mmPerCss * kHzPerMm, bw = (typeof bandwidth === 'number' ? bandwidth : 30e6) / 1000;
        var z = Math.max(0, Math.min(typeof zoom_levels_max === 'number' ? zoom_levels_max : 14, Math.round(log2(bw / desired1))));
        ext_set_zoom(ext_zoom.ABS, z);
      } else if (k === 'owrx' || k === 'owrx+') {
        if (typeof zoom_levels === 'undefined' || typeof zoom_set !== 'function') return;
        var w2 = typeof waterfallWidth === 'function' ? waterfallWidth() : (wf() ? wf().w : 0);
        var desired2 = w2 * mmPerCss * kHzPerMm, bw2 = bandwidth / 1000, bestL = 0, bestD = 1e9, l;
        for (l = 0; l < zoom_levels.length; l++) {
          var d2 = Math.abs(log2(bw2 / zoom_levels[l] / desired2));
          if (d2 < bestD) { bestD = d2; bestL = l; }
        }
        zoom_set(bestL);
      } else if (k === 'ubersdr') {
        var w3 = wf(), desired3 = (w3 ? w3.w : visualViewport.width) * mmPerCss * kHzPerMm;
        UberSDR.command('spectrum', { span: Math.round(desired3 * 1000) }).catch(function () { });
      } else {
        __post('zoom|unsupported');
      }
    } catch (e) { }
  };
  // Boutons + et − de l'écran principal : un palier du zoom propre au WebSDR (même effet que ses propres boutons de zoom). Renvoie
  // true si c'est fait, false si ce WebSDR n'a pas de zoom connu (l'application garde alors le zoom de la page).
  L.zoomStep = function (dir) {
    clearTimeout(L.zoomTimer);
    clearTimeout(L.zoomHold); L.zoomHold = 0;   // zoom voulu : la garde de fréquence n'a plus rien à remettre
    var k = detect();
    try {
      if (k === 'ubersdr') {
        var bs = document.querySelectorAll('button'), want = dir > 0 ? /^zoom in/i : /^zoom out/i, i;
        for (i = 0; i < bs.length; i++) if (want.test(bs[i].title || '')) { bs[i].click(); return true; }
        return false;
      }
      if (k === 'kiwi' && typeof zoom_step === 'function' && typeof ext_zoom === 'object' && ext_zoom.IN !== undefined && ext_zoom.OUT !== undefined) { zoom_step(dir > 0 ? ext_zoom.IN : ext_zoom.OUT); return true; }
      if (k === 'websdr' && typeof wfset === 'function') { wfset(dir > 0 ? 0 : 1); return true; }
      if ((k === 'owrx' || k === 'owrx+') && typeof zoom_set === 'function' && typeof zoom_level === 'number' && typeof zoom_levels !== 'undefined') { zoom_set(Math.max(0, Math.min(zoom_levels.length - 1, zoom_level + dir))); return true; }
    } catch (e) { }
    return false;
  };
  // Zoom propre du WebSDR retenu par WebSDR (favori) : zoomReport() envoie « zv|valeur » à l'application (valeur entière : niveau de zoom de
  // Kiwi et d'OpenWebRX, largeur de spectre en Hz d'UberSDR, log2 de khz/pixel x 100 de websdr.org) ; zoomWrite(v) remet cette valeur.
  L.zoomReport = function () {
    try {
      var k = detect();
      if (k === 'kiwi' || k === 'owrx' || k === 'owrx+') { if (typeof zoom_level === 'number') __post('zv|' + Math.round(zoom_level)); }
      else if (k === 'websdr') { if (typeof khzperpixel === 'number' && khzperpixel > 0) __post('zv|' + Math.round(Math.log(khzperpixel) / Math.LN2 * 100)); }
      else if (k === 'ubersdr') UberSDR.get('spectrum').then(function (r) { if (r && r.span) __post('zv|' + Math.round(r.span)); }, function () { });
    } catch (e) { }
  };
  L.zoomWrite = function (v) {
    clearTimeout(L.zoomTimer);
    clearTimeout(L.zoomHold); L.zoomHold = 0;
    try {
      var k = detect();
      if (k === 'kiwi') ext_set_zoom(ext_zoom.ABS, v);
      else if (k === 'owrx' || k === 'owrx+') zoom_set(v);
      else if (k === 'ubersdr') UberSDR.command('spectrum', { span: v }).catch(function () { });
      else if (k === 'websdr') {
        var tries = 0, step = function () {
          if (typeof khzperpixel !== 'number' || typeof wfset !== 'function') return;
          var cur = Math.log(khzperpixel) / Math.LN2 * 100, d = v - cur;
          if (Math.abs(d) < 50 || tries++ > 16) return;
          wfset(d < 0 ? 0 : 1);   // wfset(0) zoome d'un palier (khz/pixel divisé par 2), wfset(1) dézoome
          L.zoomTimer = setTimeout(step, 700);
        };
        step();
      }
    } catch (e) { }
  };
  function detect() {
    if (window.UberSDR && typeof UberSDR.command === 'function' && typeof UberSDR.state === 'function') return 'ubersdr';
    // PhantomSDR (avec module CATsync) : imite en partie Kiwi/websdr.org, à reconnaître avant eux.
    if (window.spectrumAudio && typeof window.__catsync_setfreq_impl === 'function' && typeof window.setfreq === 'function') return 'phantom';
    if (typeof window.ext_tune === 'function' && typeof window.ext_get_freq === 'function') return 'kiwi';
    if (typeof window.nominalfreq === 'function' && typeof window.set_mode === 'function' && typeof window.setfreqb === 'function') return 'websdr';
    if (window.UI && typeof UI.getFrequency === 'function' && typeof UI.setFrequency === 'function' && typeof UI.getModulation === 'function') return 'owrx+';
    if (window.jQuery && jQuery.fn && jQuery.fn.demodulatorPanel && typeof window.center_freq === 'number') return 'owrx';
    return '';
  }
  // OpenWebRX à plusieurs profils (un par bande) : une fréquence hors du profil actif ne peut pas être réglée.
  // On choisit le profil qui la couvre d'après son nom ('HF_7MHz', 'VHF_144-146MHz', '40m'...), on bascule,
  // puis on règle la fréquence une fois le nouveau profil chargé.
  var BANDS = { '160m': [1.8, 2.0], '80m': [3.5, 3.8], '60m': [5.3, 5.45], '40m': [7.0, 7.2], '30m': [10.1, 10.15],
    '20m': [14.0, 14.35], '17m': [18.068, 18.168], '15m': [21.0, 21.45], '12m': [24.89, 24.99], '10m': [28.0, 29.7],
    '6m': [50, 52], '4m': [70, 70.5], '2m': [144, 146], '70cm': [430, 440], '23cm': [1240, 1300] };
  function profileRange(name) {
    var n = (name || '').replace(/,/g, '.'), m = n.match(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*MHz/i);
    if (m) return [parseFloat(m[1]), parseFloat(m[2])];
    m = n.match(/(\d+(?:\.\d+)?)\s*MHz/i);
    if (m) { var c = parseFloat(m[1]); return [c - 1, c + 2]; }
    m = n.toLowerCase().match(/(\d+)\s*(cm|m)\b/);
    if (m && BANDS[m[1] + m[2]]) return BANDS[m[1] + m[2]];
    return null;
  }
  function owrxInRange(hz) {
    return typeof window.center_freq === 'number' && typeof window.bandwidth === 'number'
      && Math.abs(hz - center_freq) <= bandwidth / 2 - 1000;
  }
  function findProfile(hz) {
    var mhz = hz / 1e6, best = null, bestWidth = 1e9;
    var opts = document.querySelectorAll('#openwebrx-sdr-profiles-listbox option');
    for (var i = 0; i < opts.length; i++) {
      var r = profileRange(opts[i].textContent);
      if (r && mhz >= r[0] && mhz <= r[1] && r[1] - r[0] < bestWidth) { best = opts[i].value; bestWidth = r[1] - r[0]; }
    }
    return best;
  }
  function owrxTune(k, hz, mode) {
    var m = mode === 'fm' ? 'nfm' : mode;
    if (k === 'owrx+') {
      if (m) UI.setModulation(m);
      if (hz) UI.setFrequency(hz, false);
    } else {
      if (m) jQuery('#openwebrx-panel-receiver').demodulatorPanel().setMode(m);
      var d = owrxDemod();
      if (hz && d) d.set_offset_frequency(hz - center_freq);
    }
  }

  function owrxDemod() {
    var p = jQuery('#openwebrx-panel-receiver').demodulatorPanel();
    return p ? p.getDemodulator() : null;
  }

  // UberSDR v2 : API de page window.UberSDR, asynchrone. On relit 'tuning' à chaque tour et on garde la dernière réponse
  // (un abonnement lancé pendant le chargement de la page peut ne jamais aboutir).
  function uberTuning() {
    // Abonnement : la page prévient à chaque changement (~30 ms) ; la lecture ci-dessous, une réponse en retard
    // (~300 ms), reste en secours.
    if (!L.uberSub) {
      L.uberSub = true;
      try {
        UberSDR.on('tuning', function (v) { if (v && v.frequency) { L.uberTuning = v; L.poll(); } });
        Promise.resolve(UberSDR.subscribe(['tuning'])).catch(function () { });
      } catch (e) { }
    }
    if (!L.uberBusy) {
      L.uberBusy = true;
      UberSDR.get('tuning').then(
        function (t) { L.uberTuning = t; L.uberBusy = false; },
        function () { L.uberBusy = false; });
    }
    return L.uberTuning;
  }
  // Session UberSDR démarrée (« Click to start » passé) depuis plus de 0,7 s. Avant, un réglage ne part pas vers le
  // serveur et la page le remplace au démarrage par sa propre fréquence : l'affichage et le son ne concordaient plus.
  function uberRunning() {
    if (!L.uberRunAt && !L.uberSessBusy) {
      L.uberSessBusy = true;
      UberSDR.get('session').then(
        function (s) { if (s && s.running && !L.uberRunAt) L.uberRunAt = Date.now(); L.uberSessBusy = false; },
        function () { L.uberSessBusy = false; });
    }
    return L.uberRunAt && Date.now() - L.uberRunAt > 700;
  }

  L.get = function () {
    var k = detect();
    try {
      if (k === 'ubersdr') { var t = uberTuning(); if (t && t.frequency) return { k: k, f: t.frequency, m: t.mode }; return null; }
      if (k === 'phantom') {
        // Fréquence réellement écoutée : position de la porteuse dans la bande reçue (audioM, en points). Elle suit tous
        // les réglages, y compris un clic dans le spectre ou la cascade, qui ne met pas à jour __catsync_state.
        // À défaut : l'afficheur (MHz), puis __catsync_state.
        var sa = spectrumAudio, hz = 0;
        if (sa && sa.audioMaxSize > 0 && sa.totalBandwidth > 0 && typeof sa.audioM === 'number' && sa.audioM > 0)
          hz = Math.round(sa.baseFreq + sa.audioM * sa.totalBandwidth / sa.audioMaxSize);
        if (!hz) { var inp = document.querySelector('input.font-mono'); hz = inp ? parseFloat(inp.value) * 1e6 : 0; }
        if (!hz) { var st = window.__catsync_state; hz = st && st.hz || 0; }
        return { k: k, f: hz, m: spectrumAudio.demodulation };
      }
      if (k === 'kiwi') return { k: k, f: ext_get_freq(), m: ext_get_mode() };
      if (k === 'websdr') return { k: k, f: nominalfreq() * 1000, m: window.mode };
      if (k === 'owrx+') return { k: k, f: UI.getFrequency(), m: UI.getModulation() };
      if (k === 'owrx') { var d = owrxDemod(); if (d) return { k: k, f: d.get_offset_frequency() + center_freq, m: d.get_modulation() }; }
    } catch (e) { }
    return null;
  };

  // hz = 0 : ne pas changer la fréquence ; mode = '' : ne pas changer le mode. mode : lsb usb cw am fm
  // Un changement de fréquence ne doit pas changer le zoom du spectre : on note le zoom avant la première commande d'une série
  // et, 1,5 s après la dernière, on le remet si la page l'a modifié (KiwiSDR, websdr.org, OpenWebRX). Le zoom demandé par
  // l'utilisateur (+, − ou geste) passe par L.spectrumZoom, qui annule cette garde.
  L.zoomGet = function (k) {
    try {
      if (k === 'kiwi' && typeof zoom_level === 'number') return zoom_level;
      if (k === 'websdr' && typeof khzperpixel === 'number') return khzperpixel;
      if ((k === 'owrx' || k === 'owrx+') && typeof zoom_level === 'number') return zoom_level;
    } catch (e) { }
    return null;
  };
  L.zoomPut = function (k, z, tries) {
    try {
      if (k === 'kiwi') ext_set_zoom(ext_zoom.ABS, z);
      else if (k === 'owrx' || k === 'owrx+') zoom_set(z);
      else if (k === 'websdr') {
        var r = Math.log(khzperpixel / z) / Math.LN2;
        if (Math.abs(r) < 0.5 || (tries || 0) > 12) return;
        wfset(r > 0 ? 0 : 1);
        L.zoomTimer = setTimeout(function () { L.zoomPut(k, z, (tries || 0) + 1); }, 900);
      }
    } catch (e) { }
  };
  L.zoomHold = 0;
  L.zoomRef = null;
  L.zoomGuard = function (k) {
    if (!L.zoomHold) L.zoomRef = L.zoomGet(k);
    clearTimeout(L.zoomHold);
    if (L.zoomRef === null) { L.zoomHold = 0; return; }
    L.zoomHold = setTimeout(function () {
      L.zoomHold = 0;
      var z = L.zoomGet(k);
      if (z !== null && z !== L.zoomRef) L.zoomPut(k, L.zoomRef, 0);
    }, 1500);
  };
  L.set = function (hz, mode) {
    var k = detect();
    L.zoomGuard(k);
    try {
      if (k === 'phantom') {
        // setfreq : valeur en kHz (en dessous de 1e6 la page la prend pour des kHz) ; set_mode : nom en majuscules.
        // La page choisit elle-même le mode de la bande quand la fréquence change (LSB sur 40 m…) : fréquence
        // d'abord, puis le mode voulu, ou celui d'avant (sinon ce changement repartirait vers le poste).
        var keep = String(spectrumAudio.demodulation || '');
        if (hz) setfreq(hz / 1000);
        var want = mode ? mode.toUpperCase() : keep.toUpperCase();
        if (want && want !== String(spectrumAudio.demodulation || '').toUpperCase()) set_mode(want);
      } else if (k === 'ubersdr') {
        var args = { ensureVisible: true };
        if (hz) args.frequency = hz;
        if (mode) args.mode = mode === 'fm' ? 'nfm' : mode === 'cw' ? 'cwu' : mode;
        UberSDR.command('tune', args).catch(function () { });
      } else if (k === 'kiwi') {
        var km = mode === 'fm' ? 'nbfm' : mode;
        // Sans zoom précisé, ext_tune « zoome sur la bande » (le spectre se dézoomait pendant le réglage, puis la garde le remettait) : ext_zoom.CUR garde le zoom actuel.
        ext_tune(hz ? hz / 1000 : null, km || ext_get_mode(), typeof ext_zoom === 'object' ? ext_zoom.CUR : undefined, 0);
      } else if (k === 'websdr') {
        if (mode && mode.toUpperCase() !== String(window.mode).toUpperCase()) set_mode(mode);
        if (hz) {
          // Fréquence hors de la bande affichée : on change de bande comme le bouton de la page (80, 40, 20…).
          // En vue « une bande » (Bordeaux), setfreqb ne le fait pas : seul le chiffre changeait, la cascade restait
          // sur l'ancienne bande. Le changement de bande inverse LSB/USB : le mode d'avant est remis.
          var b = websdrBand(hz / 1000);
          if (b >= 0 && b !== window.band && typeof window.setband === 'function') {
            var before = String(window.mode);
            setband(b);
            if (typeof window.bandeButton === 'function') bandeButton(b);
            if (String(window.mode).toUpperCase() !== before.toUpperCase()) set_mode(before.toLowerCase());
          }
          setfreqb(hz / 1000);
        }
      } else if (k === 'owrx+' || k === 'owrx') {
        if (hz && !owrxInRange(hz)) {
          var prof = findProfile(hz), sel = document.getElementById('openwebrx-sdr-profiles-listbox');
          if (prof && sel && typeof window.sdr_profile_changed === 'function') {
            // Mode à remettre après la bascule (le nouveau profil a son propre mode par défaut).
            var cur = L.get();
            L.pending = { hz: hz, mode: mode || (cur ? Modes(cur.m) : ''), until: Date.now() + 12000 };
            if (sel.value !== prof) { sel.value = prof; sdr_profile_changed(); }
            return;
          }
        }
        owrxTune(k, hz, mode);
      }
    } catch (e) { }
    if (L.bw && mode) setTimeout(L.applyBw, 500);   // un changement de mode rend à la page son filtre d'origine
    L.poll();
  };

  // Largeur de bande (Hz) du signal écouté. SSB : bord à 300 Hz de la porteuse, du côté du mode ; AM, FM, CW : centrée sur
  // le centre actuel du filtre. L.bw = 0 : filtre d'origine de la page (non modifié).
  L.bw = 0;
  L.setBw = function (bw) { L.bw = bw > 0 ? Math.round(bw) : 0; if (L.bw) L.applyBw(); };
  L.applyBw = function () {
    var bw = L.bw, k = detect(), s = bw ? L.get() : null;
    if (!bw || !k || !s) return;
    var m = String(s.m || '').toLowerCase(), side = m === 'lsb' ? -1 : m === 'usb' ? 1 : 0, E = 300, cur = null, p;
    try {
      if (k === 'websdr') cur = [window.lo * 1000, window.hi * 1000];
      else if (k === 'kiwi') { var kp = ext_get_passband(); cur = [kp.low, kp.high]; }
      else if (k === 'owrx+' || k === 'owrx') { var bp = (k === 'owrx+' ? UI.getDemodulator() : owrxDemod()).getBandpass(); cur = [bp.low_cut, bp.high_cut]; }
      else if (k === 'ubersdr') { var ut = uberTuning(); if (ut && ut.bandwidthLow != null) cur = [ut.bandwidthLow, ut.bandwidthHigh]; }
    } catch (e) { }
    var centre = cur && isFinite(cur[0]) && isFinite(cur[1]) ? (cur[0] + cur[1]) / 2 : 0;
    p = side > 0 ? [E, E + bw] : side < 0 ? [-E - bw, -E] : [centre - bw / 2, centre + bw / 2];
    try {
      if (k === 'websdr') { window.lo = p[0] / 1000; window.hi = p[1] / 1000; updbw(); }
      else if (k === 'kiwi') ext_set_passband(Math.round(p[0]), Math.round(p[1]));
      else if (k === 'owrx+' || k === 'owrx') (k === 'owrx+' ? UI.getDemodulator() : owrxDemod()).setBandpass({ low_cut: Math.round(p[0]), high_cut: Math.round(p[1]) });
      else if (k === 'ubersdr') UberSDR.command('passband', { low: Math.round(p[0]), high: Math.round(p[1]) }).catch(function () { });
      else if (k === 'phantom') {
        // Largeur en points du spectre ; la page décale les trois valeurs de réserve de 200/750/200 Hz.
        var a = spectrumAudio, r = a.getAudioRange(), bin = a.totalBandwidth / a.audioMaxSize, n = bw / bin, l2, r2, mm = r[1];
        if (m === 'lsb') { l2 = mm - n; r2 = mm; } else if (m === 'usb') { l2 = mm; r2 = mm + n; } else { var c = (r[0] + r[2]) / 2; l2 = c - n / 2; r2 = c + n / 2; }
        a.setAudioRange(l2, mm, r2, l2 - 200 / bin, mm - 750 / bin, r2 - 200 / bin);
      }
    } catch (e) { }
  };

  // Bordeaux : rappel du mode à côté du S-mètre, tenu à jour seulement par ses boutons de mode (ni par ses boutons
  // de bande, qui inversent pourtant LSB/USB, ni par SDRLink) : remis d'accord avec le mode réel de la page.
  function modeLabel() {
    var el = document.getElementById('getmode'), m = String(window.mode || '').toLowerCase();
    if (!el || !m || typeof window.ModeID !== 'function') return;
    var want = m.charAt(0).toUpperCase() + m.substring(1);
    if (el.innerHTML !== want) ModeID(want);
  }

  // websdr.org : bande (index dans bi) qui contient la fréquence f en kHz, -1 si aucune.
  function websdrBand(f) {
    if (!window.bi || typeof window.nvbands !== 'number') return -1;
    for (var i = 0; i < nvbands; i++) {
      var e = bi[i];
      if (e && f > e.centerfreq - e.samplerate / 2 - 4 && f < e.centerfreq + e.samplerate / 2 + 4) return i;
    }
    return -1;
  }

  // Mode OpenWebRX ramené à la famille comprise par owrxTune.
  function Modes(m) {
    m = String(m || '').toLowerCase();
    return m === 'nfm' || m === 'wfm' ? 'fm' : m;
  }

  L.poll = function () {
    // Bascule de profil OpenWebRX en cours : rien n'est signalé à SDRLink (la fréquence transitoire du nouveau
    // profil ne doit pas être recopiée sur le poste) ; on règle la fréquence dès que le profil est chargé.
    if (L.pending) {
      var k = detect();
      if (Date.now() > L.pending.until) { L.pending = null; return; }
      var ready = k === 'owrx+' ? !!UI.getDemodulator() : k === 'owrx' && !!owrxDemod();
      if (!ready || !owrxInRange(L.pending.hz)) return;
      try { owrxTune(k, L.pending.hz, L.pending.mode); } catch (e) { }
      // Terminé seulement quand la page affiche bien la fréquence voulue (sinon nouvel essai au tour suivant).
      var now = L.get();
      if (!now || Math.abs(now.f - L.pending.hz) > 50) return;
      L.pending = null;
    }
    // Éléments <audio>/<video> créés après le dernier réglage (sortie vers un autre périphérique, par ex.).
    if (L.volume !== 1) {
      var media = document.querySelectorAll('audio,video'), mv = Math.min(1, L.volume);
      for (var i = 0; i < media.length; i++) if (media[i].volume !== mv) media[i].volume = mv;
    }
    var s = L.get();
    if (!s || !(s.f > 0)) return;
    // websdr.org : la page règle elle-même sa fréquence de départ à la fin du chargement (onload), puis au démarrage
    // du son ; signalée plus tôt, SDRLink la réglerait pour rien et recopierait ensuite ce saut sur le poste.
    if (s.k === 'websdr' && !(window.allloadeddone || (L.loadedAt && Date.now() - L.loadedAt > 4000))) return;
    if (s.k === 'ubersdr' && !uberRunning()) return;
    // PhantomSDR : réglé avant les premiers échantillons audio, il restait muet ; on attend que le son joue.
    if (s.k === 'phantom' && !(window.spectrumAudio && spectrumAudio.playTime)) return;
    squelch(s);
    if (s.k === 'websdr') modeLabel();
    var msg = s.k + '|' + Math.round(s.f) + '|' + String(s.m || '');
    if (msg !== L.last) {
      L.last = msg;
      // « |u » : l'utilisateur vient d'agir sur la page (clic, touche, molette). SDRLink suit alors ce changement même
      // pendant la mise en place de la page, où un changement venu de la page seule est remis sur le poste.
      var user = Date.now() - L.userAt < 1500;
      try { __post(msg + (user ? '|u' : '')); } catch (e) { }
    }
  };
  // Seuls les gestes réels comptent (isTrusted) : les appuis simulés par SDRLink au démarrage ne comptent pas.
  L.userAt = 0;
  ['pointerdown', 'mousedown', 'pointerup', 'keydown', 'wheel', 'touchstart', 'touchend'].forEach(function (t) {
    window.addEventListener(t, function (e) { if (e.isTrusted) L.userAt = Date.now(); }, true);
  });
  window.addEventListener('pointermove', function (e) { if (e.isTrusted && e.buttons) L.userAt = Date.now(); }, true);
  // Appui de la souris dans la page, signalé tout de suite (avant le changement de fréquence qu'il peut faire) :
  // SDRLink arrête un scan en cours et garde la fréquence scannée à ce moment.
  window.addEventListener('pointerdown', function (e) {
    if (e.isTrusted) { try { __post('click'); } catch (x) { } }
  }, true);

  window.addEventListener('load', function () { L.loadedAt = Date.now(); });
  setInterval(L.poll, 125);   // un changement fait sur la page est signalé à SDRLink en 60 ms en moyenne

  // Squelch ouvert (websdr.org : case « squelch », OpenWebRX : curseur au minimum), sauf en FM à partir de 30 MHz
  // (relais, FM VHF/UHF) où il est remis tel que la page l'avait. Appliqué au chargement puis seulement quand on entre
  // ou sort de la FM VHF : un squelch remis à la main par l'utilisateur est laissé tel quel.
  function squelch(s) {
    var want = /fm/i.test(String(s.m || '')) && s.f >= 30e6;
    if (want === L.sqWant) return;
    var el = s.k === 'websdr' ? document.getElementById('squelchcheckbox')
           : s.k === 'owrx+' || s.k === 'owrx' ? document.querySelector('.openwebrx-squelch-slider') : null;
    if (!el) return;
    L.sqWant = want;
    try {
      if (el.type === 'checkbox') {
        if (typeof window.setsquelch !== 'function') return;
        if (!want && el.checked) { L.sqWas = true; el.checked = false; window.setsquelch(false); }
        else if (want && L.sqWas === true && !el.checked) { L.sqWas = null; el.checked = true; window.setsquelch(true); }
      } else {
        var min = parseFloat(el.min), v = parseFloat(el.value);
        if (!want && v > min) { L.sqWas = el.value; slide(el, el.min); }
        else if (want && L.sqWas != null && v <= min) { slide(el, L.sqWas); L.sqWas = null; }
      }
    } catch (e) { }
  }
  function slide(el, v) {
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Démarrage sans clic : la lecture automatique étant permise, seul UberSDR attend encore un clic sur
  // « Click to start ». SDRLink clique une fois à la place de l'utilisateur, dans les 30 s qui suivent l'ouverture.
  var startAt = Date.now(), startTimer = setInterval(function () {
    var b = document.querySelector('button.start__go:not(.start__go--alt)');
    if (b && b.offsetParent !== null) { clearInterval(startTimer); try { b.click(); } catch (e) { } }
    else if (Date.now() - startAt > 30000) clearInterval(startTimer);
  }, 500);

  // PhantomSDR (French Alps…) : voile « Tap to enable audio » ; la page attend un appui de souris n'importe où
  // pour activer le son et retirer le voile. SDRLink le simule, toutes les 0,5 s tant que le voile est là (la page
  // peut l'afficher avant d'écouter l'appui), dans les 30 s qui suivent l'ouverture.
  var tapTimer = setInterval(function () {
    if (Date.now() - startAt > 30000) { clearInterval(tapTimer); return; }
    var v = document.getElementById('startaudio');
    if (!v || v.offsetParent === null) return;
    try { document.documentElement.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); } catch (e) { }
  }, 500);

  // PhantomSDR : après un changement de fréquence (de SDRLink, du clavier ou d'un clic dans le spectre), le son
  // décodé tombe parfois à zéro 1 à 3 s plus tard et le reste, bien que les trames continuent d'arriver ; changer de
  // mode puis revenir le relance. SDRLink renvoie le mode courant au serveur dès qu'une demi-seconde entière de trames
  // reste muette (le squelch ou le mute de la page arrêtent les trames avant : ils ne la déclenchent pas). Trois
  // essais au plus, rendus quand le son revient.
  var ph = { fr: 0, pk: 0, at: 0, tries: 0 };
  setInterval(function () {
    var a = window.spectrumAudio;
    if (!a || typeof a.playPCM !== 'function' || typeof a.setAudioDemodulation !== 'function') return;
    if (!a.__sdrlinkPcm) {
      var play = a.playPCM;
      a.playPCM = function (e) {
        ph.fr++;
        try { for (var i = 0; i < e.length; i += 4) { var v = e[i] < 0 ? -e[i] : e[i]; if (v > ph.pk) ph.pk = v; } } catch (x) { }
        return play.apply(this, arguments);
      };
      a.__sdrlinkPcm = true;
      ph.at = Date.now();
      return;
    }
    if (a.audioM !== ph.m) { ph.m = a.audioM; ph.tries = 0; }   // nouvelle fréquence : nouveaux essais
    if (Date.now() - ph.at < 500) return;
    if (ph.fr >= 10 && ph.pk < 0.0005) {
      if (ph.tries < 3 && a.playTime) { ph.tries++; try { a.setAudioDemodulation(a.demodulation); } catch (e) { } }
    } else if (ph.pk >= 0.0005) ph.tries = 0;
    ph.fr = 0; ph.pk = 0; ph.at = Date.now();
  }, 250);

  // KiwiSDR complet : SDRLink appuie sur « Enter queue » (file d'attente) ; KiwiSDR recharge ensuite la page de
  // lui-même dès qu'un canal se libère. Avec des canaux à mot de passe, « Queue or Camp » mène d'abord à cet écran.
  // Une fois par ouverture, dans les 30 s : une sortie de file voulue par l'utilisateur n'est pas annulée.
  var queueTimer = setInterval(function () {
    if (Date.now() - startAt > 30000) { clearInterval(queueTimer); return; }
    if (!window.kiwi) return;
    var btns = document.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i], t = (b.textContent || '').trim();
      if (b.offsetParent === null) continue;
      if ((t === 'Enter queue' && !window.kiwi.queued) || t === 'Queue or Camp') { clearInterval(queueTimer); try { b.click(); } catch (e) { } return; }
    }
  }, 500);
})();
