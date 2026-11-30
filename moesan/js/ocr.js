/* =========================================================
   뫼산 차트 분석기 - 가격축 / 종목명 / 시간봉 자동 인식 (Tesseract.js, 서버 불필요)
   ========================================================= */
(function (root) {
  'use strict';
  let workerP = null;
  const BASE = (root.MOESAN_BASE || '') + 'lib/tesseract/';

  function getWorker() {
    if (!workerP) {
      workerP = root.Tesseract.createWorker('eng', 1, {
        workerPath: BASE + 'worker.min.js',
        corePath: BASE + 'core',
        langPath: BASE + 'lang',
        gzip: true,
        logger: () => {}
      });
    }
    return workerP;
  }

  /* 영역을 확대 + 흑백 처리해서 OCR 정확도 향상 */
  function prep(img, rect, scale, dark) {
    const w = Math.max(1, rect.x1 - rect.x0), h = Math.max(1, rect.y1 - rect.y0);
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, rect.x0, rect.y0, w, h, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const r = d.data[i], g = d.data[i + 1], b = d.data[i + 2];
      let v = 0.299 * r + 0.587 * g + 0.114 * b;
      if (dark) v = 255 - v;               // 어두운 테마는 반전(흰 바탕 검은 글씨)
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
    }
    ctx.putImageData(d, 0, 0);
    return c;
  }

  function parseNum(t) {
    const s = String(t).replace(/[,\s]/g, '').replace(/[oO]/g, '0');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const v = parseFloat(s);
    return isFinite(v) && v > 0 ? v : null;
  }

  /* y(px) ↔ 가격 직선/로그 회귀 (이상치 제거) */
  function fitScale(pts) {
    if (pts.length < 2) return null;
    function robust(tr) {
      const P = pts.map(p => ({ y: p.y, v: tr(p.p) }));
      const slopes = [];
      for (let a = 0; a < P.length; a++) for (let b = a + 1; b < P.length; b++) {
        if (Math.abs(P[b].y - P[a].y) < 4) continue;
        const m = (P[b].v - P[a].v) / (P[b].y - P[a].y);
        if (m < 0) slopes.push(m);
      }
      if (!slopes.length) return null;
      slopes.sort((x, y) => x - y);
      const m = slopes[Math.floor(slopes.length / 2)];
      const bs = P.map(p => p.v - m * p.y).sort((x, y) => x - y);
      const b = bs[Math.floor(bs.length / 2)];
      const range = Math.max(...P.map(p => p.v)) - Math.min(...P.map(p => p.v)) || 1;
      const inl = P.filter(p => Math.abs(p.v - (m * p.y + b)) <= range * 0.015);
      if (inl.length < 2) return null;
      // 최소제곱 재적합
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      inl.forEach(p => { sx += p.y; sy += p.v; sxx += p.y * p.y; sxy += p.y * p.v; });
      const k = inl.length;
      const den = k * sxx - sx * sx;
      const m2 = den ? (k * sxy - sx * sy) / den : m, b2 = den ? (sy - m2 * sx) / k : b;
      let err = 0; inl.forEach(p => { err += Math.abs(p.v - (m2 * p.y + b2)) / range; });
      return { m: m2, b: b2, n: k, err: err / k };
    }
    const lin = robust(v => v), lg = robust(v => Math.log(v));
    let use = lin, log = false;
    if (lg && (!lin || lg.n > lin.n || (lg.n === lin.n && lg.err < lin.err * 0.6))) { use = lg; log = true; }
    if (!use || use.n < 2) return null;
    const { m, b } = use;
    return {
      log, inliers: use.n,
      price: y => log ? Math.exp(m * y + b) : m * y + b,
      inv: p => ((log ? Math.log(p) : p) - b) / m
    };
  }

  async function readPriceAxis(img, layout) {
    const T = await getWorker();
    const ax = layout.axis;
    const rect = { x0: ax.x0 + 1, y0: ax.y0, x1: Math.min(layout.W, ax.x1 + 1), y1: ax.y1 };
    if (rect.x1 - rect.x0 < 12) return null;
    const scale = Math.max(2, Math.min(4, 60 / Math.max(10, (rect.x1 - rect.x0) / 6)));
    const c = prep(img, rect, scale, layout.dark);
    await T.setParameters({ tessedit_char_whitelist: '0123456789.,', tessedit_pageseg_mode: '11' });
    const { data } = await T.recognize(c);
    const pts = [];
    (data.words || []).forEach(w => {
      const v = parseNum(w.text);
      if (v == null || w.confidence < 40) return;
      const y = (w.bbox.y0 + w.bbox.y1) / 2 / scale + rect.y0;
      pts.push({ y, p: v });
    });
    return fitScale(pts);
  }

  async function readLegend(img, layout) {
    const T = await getWorker();
    const f = layout.frame;
    const rect = { x0: f.x0, y0: f.y0, x1: f.x0 + Math.round((f.x1 - f.x0) * 0.5), y1: f.y0 + Math.max(24, Math.round((f.y1 - f.y0) * 0.045)) };
    const c = prep(img, rect, 3, layout.dark);
    await T.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '7' });
    const { data } = await T.recognize(c);
    const text = (data.text || '').replace(/\s+/g, ' ').trim();
    let ticker = null, timeframe = null;
    const tk = text.match(/\b([A-Z][A-Z0-9.\-]{1,14})\b/);
    if (tk && !/^(TRADINGVIEW|LAST|PRICE|NYSE|NASDAQ|GATE|BINANCE|KRX|O|H|L|C)$/i.test(tk[1])) ticker = tk[1];
    const tf = text.match(/\b(\d{1,3})\s?(m|h|D|W|M)\b/) || text.match(/\b(\d{1,3})(분|시간|일|주|월)/);
    if (tf) timeframe = normalizeTF(tf[1], tf[2]);
    return { text, ticker, timeframe };
  }

  function normalizeTF(num, unit) {
    const map = { m: '분봉', h: '시간봉', D: '일봉', W: '주봉', M: '월봉', 분: '분봉', 시간: '시간봉', 일: '일봉', 주: '주봉', 월: '월봉' };
    const u = map[unit] || '';
    if ((unit === 'D' || unit === 'W' || unit === 'M' || unit === '일' || unit === '주' || unit === '월') && num === '1') return u;
    return num + u;
  }

  root.MoesanOCR = { readPriceAxis, readLegend, fitScale, getWorker };
})(window);
