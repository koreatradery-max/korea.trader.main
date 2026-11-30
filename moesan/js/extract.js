/* =========================================================
   뫼산 차트 분석기 - 차트 이미지 → 캔들 데이터 추출
   - 배경/플롯 영역/가격축 감지
   - 캔들 색(상승/하락) 자동 판별 (초록·빨강 / 빨강·파랑)
   - 캔들 간격(pitch) 추정 후 봉 단위로 고가·저가·시가·종가 추출
   좌표는 모두 원본 이미지 픽셀 기준 (y가 작을수록 가격이 높음)
   ========================================================= */
(function (root) {
  'use strict';

  function rgb2hsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 0) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return [h, mx === 0 ? 0 : d / mx, mx];
  }

  function hueClass(h, s, v) {
    if (s < 0.16 || v < 0.2) return 0;
    if (h <= 18 || h >= 335) return 1;        // red
    if (h >= 85 && h <= 185) return 2;        // green / teal
    if (h >= 195 && h <= 255) return 3;       // blue
    return 0;                                 // orange·yellow·purple = 작도/보조선 → 제외
  }

  /* ---------- 배경색 ---------- */
  function detectBackground(img) {
    const { data, width: W, height: H } = img;
    const hist = new Map();
    const step = Math.max(2, Math.floor(Math.min(W, H) / 300));
    for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
      const p = (y * W + x) * 4;
      const key = (data[p] >> 3) << 10 | (data[p + 1] >> 3) << 5 | (data[p + 2] >> 3);
      hist.set(key, (hist.get(key) || 0) + 1);
    }
    let best = 0, bk = 0;
    hist.forEach((v, k) => { if (v > best) { best = v; bk = k; } });
    const r = ((bk >> 10) & 31) * 8 + 4, g = ((bk >> 5) & 31) * 8 + 4, b = (bk & 31) * 8 + 4;
    return [r, g, b];
  }

  /* ---------- 레이아웃(플롯 영역, 가격축) ---------- */
  function detectLayout(img) {
    const { data, width: W, height: H } = img;
    const bg = detectBackground(img);
    const diff = (x, y) => {
      const p = (y * W + x) * 4;
      return Math.abs(data[p] - bg[0]) + Math.abs(data[p + 1] - bg[1]) + Math.abs(data[p + 2] - bg[2]);
    };
    const dark = (bg[0] + bg[1] + bg[2]) / 3 < 110;

    // 1) 배경이 많은 영역(=차트 본체) 찾기 → 바깥 프레임/헤더 제거
    const rowBg = new Float32Array(H), colBg = new Float32Array(W);
    for (let y = 0; y < H; y++) { let c = 0, t = 0; for (let x = 0; x < W; x += 2) { t++; if (diff(x, y) < 30) c++; } rowBg[y] = c / t; }
    // 그리드선(1~4px) 때문에 끊기지 않도록 짧은 틈은 이어 붙임
    const longest = (arr, thr) => {
      let bs = 0, be = -1, s = -1, lastOn = -1;
      for (let i = 0; i <= arr.length; i++) {
        const on = i < arr.length && arr[i] > thr;
        if (on) { if (s < 0) s = i; lastOn = i; }
        else if (s >= 0 && (i - lastOn > 5 || i === arr.length)) {
          if (lastOn - s > be - bs) { bs = s; be = lastOn; }
          s = -1;
        }
      }
      return [bs, be];
    };
    let [y0, y1] = longest(rowBg, 0.3);
    for (let x = 0; x < W; x++) { let c = 0, t = 0; for (let y = y0; y <= y1; y += 2) { t++; if (diff(x, y) < 30) c++; } colBg[x] = c / t; }
    let [x0, x1] = longest(colBg, 0.3);
    if (y1 - y0 < H * 0.3) { y0 = 0; y1 = H - 1; }
    if (x1 - x0 < W * 0.3) { x0 = 0; x1 = W - 1; }

    // 2) 구분선 후보: 거의 전체를 가로지르는 직선 (그리드보다 대비가 큰 선)
    // 선의 대표색(최빈색)이 배경과 얼마나 다른지로 판단: 그리드(옅음) < 구분선(진함)
    function lineCandidates(vertical, from, to, a0, a1) {
      const out = [];
      for (let k = from; k <= to; k++) {
        let c = 0, t = 0;
        const hist = new Map();
        for (let m = a0; m <= a1; m += 2) {
          const x = vertical ? k : m, y = vertical ? m : k;
          const d = diff(x, y);
          t++; if (d > 22) c++;
          const p = (y * W + x) * 4;
          const key = (data[p] >> 2) << 12 | (data[p + 1] >> 2) << 6 | (data[p + 2] >> 2);
          hist.set(key, (hist.get(key) || 0) + 1);
        }
        if (c / t < 0.85) continue;
        let best = 0, bk = 0; hist.forEach((v, kk) => { if (v > best) { best = v; bk = kk; } });
        if (best / t < 0.6) continue;
        const r = ((bk >> 12) & 63) * 4, g = ((bk >> 6) & 63) * 4, b = (bk & 63) * 4;
        const contrast = Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]);
        if (contrast > 22) out.push({ k, contrast });
      }
      if (!out.length) return out;
      const mx = Math.max(...out.map(o => o.contrast));
      return out.filter(o => o.contrast >= mx * 0.8);
    }

    const w = x1 - x0, h = y1 - y0;
    // 가격축 경계 (오른쪽)
    const vlines = lineCandidates(true, Math.floor(x0 + w * 0.55), x1 - 3, y0, y1).filter(o => o.k < x1 - 8);
    let axisX = vlines.length ? vlines[vlines.length - 1].k : null;

    const plotRight = axisX != null ? axisX : x1;
    // 하단(거래량/시간축) 경계
    // 패널 구분선은 가격축 영역까지 이어짐 / 사용자가 그린 수평선(피보나치 등)은 차트 안에서 끝남
    const spansAxis = k => {
      if (axisX == null || x1 - axisX < 6) return true;
      let c = 0, t = 0;
      for (let x = axisX + 2; x <= x1 - 2; x++) { t++; if (diff(x, k) > 22) c++; }
      return t === 0 || c / t > 0.7;
    };
    const hlinesB = lineCandidates(false, Math.floor(y0 + h * 0.35), y1 - 3, x0, plotRight - 1).filter(o => o.k < y1 - 4 && spansAxis(o.k));
    let plotBottom = hlinesB.length ? hlinesB[0].k : null;
    const plotTop = y0;

    if (plotBottom == null) plotBottom = Math.round(y1 - h * 0.05);
    if (axisX == null) axisX = Math.round(x1 - w * 0.065);

    return {
      bg, dark, W, H,
      frame: { x0, y0, x1, y1 },
      plot: { x0: x0 + 2, y0: plotTop + 1, x1: axisX - 2, y1: plotBottom - 2 },
      axis: { x0: axisX + 1, y0: plotTop, x1: x1, y1: plotBottom }
    };
  }

  /* ---------- 캔들 마스크 ---------- */
  function buildMask(img, plot, schemeOpt) {
    const { data, width: W } = img;
    const pw = plot.x1 - plot.x0 + 1, ph = plot.y1 - plot.y0 + 1;
    const cls = new Uint8Array(pw * ph);
    const cnt = [0, 0, 0, 0];
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const p = ((y + plot.y0) * W + (x + plot.x0)) * 4;
      const [hh, s, v] = rgb2hsv(data[p], data[p + 1], data[p + 2]);
      const c = hueClass(hh, s, v);
      cls[y * pw + x] = c; cnt[c]++;
    }
    // 색 체계 판별
    let up = 2, down = 1, scheme = 'green-up';
    if (schemeOpt === 'red-up' || (schemeOpt !== 'green-up' && cnt[3] > cnt[2] && cnt[3] > 0.2 * (cnt[1] + cnt[2] + cnt[3]))) {
      up = 1; down = 3; scheme = 'red-up';
    }
    const mask = new Uint8Array(pw * ph); // 1=상승, 2=하락
    for (let i = 0; i < mask.length; i++) mask[i] = cls[i] === up ? 1 : cls[i] === down ? 2 : 0;
    return { mask, pw, ph, scheme };
  }

  /* 연결 요소로 글자·아이콘·수평선 같은 노이즈 제거 */
  function cleanMask(m) {
    const { mask, pw, ph } = m;
    const lab = new Int32Array(pw * ph).fill(-1);
    const stack = new Int32Array(pw * ph);
    let id = 0;
    for (let s = 0; s < mask.length; s++) {
      if (!mask[s] || lab[s] >= 0) continue;
      let sp = 0; stack[sp++] = s; lab[s] = id;
      let minx = 1e9, maxx = -1, miny = 1e9, maxy = -1, area = 0;
      const members = [];
      while (sp) {
        const q = stack[--sp]; members.push(q); area++;
        const qx = q % pw, qy = (q / pw) | 0;
        if (qx < minx) minx = qx; if (qx > maxx) maxx = qx; if (qy < miny) miny = qy; if (qy > maxy) maxy = qy;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = qx + dx, ny = qy + dy;
          if (nx < 0 || ny < 0 || nx >= pw || ny >= ph) continue;
          const nq = ny * pw + nx;
          if (mask[nq] && lab[nq] < 0) { lab[nq] = id; stack[sp++] = nq; }
        }
      }
      const bw = maxx - minx + 1, bh = maxy - miny + 1;
      let kill = false;
      if (area < 3) kill = true;
      else if (maxy < ph * 0.1 && bh < ph * 0.03) kill = true;                 // 상단 범례 글자
      else if (bh <= 3 && bw > pw * 0.08) kill = true;                            // 현재가 수평선 등
      else if (miny > ph * 0.92 && bh < ph * 0.06 && bw >= 6 && area / (bw * bh) < 0.6) kill = true; // 실적(E) 아이콘
      else if (bw > pw * 0.12 && bh > ph * 0.04 && area / bw < 3.2) kill = true;   // 사선(그려둔 추세선)
      if (kill) for (const q of members) mask[q] = 0;
      id++;
    }
    return m;
  }

  /* 사용자가 그려둔 직선(추세선 등) 제거: 얇은 픽셀들이 길게 일직선으로 이어지면 선으로 판단 */
  function removeDrawnLines(m) {
    const { mask, pw, ph } = m;
    const thinMax = Math.max(3, Math.round(ph / 300));   // 고해상도 이미지는 선도 두꺼움
    const tolY = Math.max(2, thinMax / 2 + 1);
    const thin = []; // [x, yMid, yStart, yEnd]
    const byCol = Array.from({ length: pw }, () => []);
    for (let x = 0; x < pw; x++) {
      let s = -1;
      for (let y = 0; y <= ph; y++) {
        const on = y < ph && mask[y * pw + x];
        if (on && s < 0) s = y;
        if (!on && s >= 0) {
          if (y - s <= thinMax) { const p = [x, (s + y - 1) / 2, s, y - 1]; thin.push(p); byCol[x].push(p); }
          s = -1;
        }
      }
    }
    if (thin.length < pw * 0.15) return m;
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let pass = 0; pass < 3; pass++) {
      let best = null;
      for (let it = 0; it < 500; it++) {
        const a = thin[(rnd() * thin.length) | 0], b = thin[(rnd() * thin.length) | 0];
        if (Math.abs(b[0] - a[0]) < pw * 0.08) continue;
        const slope = (b[1] - a[1]) / (b[0] - a[0]);
        if (Math.abs(slope) > 3) continue;
        let cnt = 0, minx = 1e9, maxx = -1;
        for (let x = 0; x < pw; x++) {
          const yp = a[1] + slope * (x - a[0]);
          if (yp < 0 || yp >= ph) continue;
          const col = byCol[x];
          for (let k = 0; k < col.length; k++) if (Math.abs(col[k][1] - yp) <= tolY) { cnt++; if (x < minx) minx = x; if (x > maxx) maxx = x; break; }
        }
        if (!best || cnt > best.cnt) best = { cnt, slope, a, minx, maxx };
      }
      if (!best || best.cnt < pw * 0.18 || best.maxx - best.minx < pw * 0.25) break;
      // 선 위의 얇은 구간만 지움(봉과 겹친 부분은 유지)
      for (let x = 0; x < pw; x++) {
        const yp = best.a[1] + best.slope * (x - best.a[0]);
        const col = byCol[x];
        for (let k = col.length - 1; k >= 0; k--) {
          const p = col[k];
          if (Math.abs(p[1] - yp) <= tolY + 0.5) {
            for (let y = p[2]; y <= p[3]; y++) mask[y * pw + x] = 0;
            col.splice(k, 1);
          }
        }
      }
      for (let k = thin.length - 1; k >= 0; k--) { const p = thin[k]; if (!byCol[p[0]].includes(p)) thin.splice(k, 1); }
    }
    return m;
  }

  /* ---------- 캔들 간격 추정 ---------- */
  function estimatePitch(colCount) {
    const n = colCount.length;
    let mean = 0; for (let i = 0; i < n; i++) mean += colCount[i]; mean /= n;
    let den = 0; for (let i = 0; i < n; i++) den += (colCount[i] - mean) ** 2;
    if (den === 0) return 4;
    const maxLag = Math.min(80, Math.floor(n / 4));
    const r = new Float32Array(maxLag + 2);
    for (let lag = 1; lag <= maxLag + 1; lag++) {
      let s = 0; for (let i = 0; i + lag < n; i++) s += (colCount[i] - mean) * (colCount[i + lag] - mean);
      r[lag] = s / den;
    }
    // 첫 번째 의미 있는 피크(하모닉 회피)
    let bestLag = 0, bestR = -1;
    for (let lag = 2; lag <= maxLag; lag++) if (r[lag] > r[lag - 1] && r[lag] >= r[lag + 1] && r[lag] > bestR) { bestR = r[lag]; bestLag = lag; }
    if (bestLag === 0 || bestR < 0.05) return 3;
    for (let lag = 2; lag < bestLag; lag++) {
      if (r[lag] > r[lag - 1] && r[lag] >= r[lag + 1] && r[lag] > 0.6 * bestR) { bestLag = lag; break; }
    }
    // 포물선 보간으로 소수점 간격
    const a = r[bestLag - 1], b = r[bestLag], c = r[bestLag + 1];
    const den2 = a - 2 * b + c;
    const off = den2 !== 0 ? 0.5 * (a - c) / den2 : 0;
    return Math.max(2, bestLag + Math.max(-0.5, Math.min(0.5, off)));
  }

  /* ---------- 봉 추출 ---------- */
  function extractCandles(img, opts) {
    opts = opts || {};
    const layout = opts.layout || detectLayout(img);
    const plot = opts.plot || layout.plot;
    const m = cleanMask(removeDrawnLines(buildMask(img, plot, opts.scheme)));
    const { mask, pw, ph } = m;

    // 열별 주(main) 구간: 가장 긴 연속 구간 + 2px 이내 이어지는 구간
    const colTop = new Int32Array(pw).fill(-1), colBot = new Int32Array(pw).fill(-1), colCount = new Float32Array(pw);
    for (let x = 0; x < pw; x++) {
      const runs = []; let s = -1;
      for (let y = 0; y <= ph; y++) {
        const on = y < ph && mask[y * pw + x];
        if (on && s < 0) s = y;
        if (!on && s >= 0) { runs.push([s, y - 1]); s = -1; }
      }
      if (!runs.length) continue;
      let bi = 0; for (let i = 1; i < runs.length; i++) if (runs[i][1] - runs[i][0] > runs[bi][1] - runs[bi][0]) bi = i;
      let t = runs[bi][0], b = runs[bi][1];
      for (let i = bi - 1; i >= 0; i--) if (t - runs[i][1] <= 3) t = runs[i][0]; else break;
      for (let i = bi + 1; i < runs.length; i++) if (runs[i][0] - b <= 3) b = runs[i][1]; else break;
      colTop[x] = t; colBot[x] = b;
      let c = 0; for (let y = t; y <= b; y++) if (mask[y * pw + x]) c++;
      colCount[x] = c;
    }

    const pitch = opts.pitch || estimatePitch(colCount);
    let first = 0; while (first < pw && colCount[first] === 0) first++;
    let last = pw - 1; while (last > 0 && colCount[last] === 0) last--;

    // 슬롯 위치: 피치 간격으로 진행하면서 주변 최대(꼬리) 열에 재정렬
    const half = Math.max(1, pitch * 0.45);
    const candles = [];
    let center = first + Math.min(pitch / 2, Math.max(0, half - 1));
    // 첫 슬롯 정렬
    {
      let bx = Math.round(center), bv = -1;
      for (let x = Math.max(0, Math.round(first)); x <= Math.min(pw - 1, Math.round(first + pitch)); x++) if (colCount[x] > bv) { bv = colCount[x]; bx = x; }
      center = bx;
    }
    let slot = 0;
    while (center <= last + half) {
      const cx = Math.round(center);
      // 국소 재정렬(±0.3 pitch) - 누적 오차 보정
      let bx = cx, bv = colCount[cx] || 0;
      const r = Math.max(1, Math.round(pitch * 0.3));
      for (let x = cx - r; x <= cx + r; x++) if (x >= 0 && x < pw && colCount[x] > bv * 1.15) { bv = colCount[x]; bx = x; }
      const xa = Math.max(0, Math.round(bx - half)), xb = Math.min(pw - 1, Math.round(bx + half));
      let hi = 1e9, lo = -1, up = 0, dn = 0;
      const rowW = new Int32Array(ph);
      // 중심(꼬리) 열의 세로 구간과 겹치는 열만 같은 봉으로 인정 → 그려둔 선·아이콘 분리
      const mt = colTop[bx], mb = colBot[bx];
      for (let x = xa; x <= xb; x++) {
        if (colTop[x] < 0 || mt < 0) continue;
        if (!(colBot[x] >= mt - 3 && colTop[x] <= mb + 3)) continue;
        if (colTop[x] < hi) hi = colTop[x];
        if (colBot[x] > lo) lo = colBot[x];
        for (let y = colTop[x]; y <= colBot[x]; y++) {
          const v = mask[y * pw + x];
          if (v) { rowW[y]++; if (v === 1) up++; else dn++; }
        }
      }
      // 봉은 세로로 이어져 있어야 함(꼬리 열이 전체 범위를 덮음) → 사선 조각 제외
      let maxRun = 0;
      for (let x = xa; x <= xb; x++) if (colTop[x] >= 0 && colBot[x] >= mt - 3 && colTop[x] <= mb + 3) maxRun = Math.max(maxRun, colBot[x] - colTop[x] + 1);
      const rng = lo - hi + 1;
      const continuous = rng < 4 || maxRun >= 0.6 * rng;
      if (lo >= 0 && (up + dn) >= 2 && continuous) {
        let maxW = 0; for (let y = hi; y <= lo; y++) if (rowW[y] > maxW) maxW = rowW[y];
        let bt = hi, bb = lo;
        if (maxW >= 3) {
          const thr = Math.max(2, Math.ceil(maxW * 0.6));
          bt = -1; bb = -1;
          for (let y = hi; y <= lo; y++) if (rowW[y] >= thr) { if (bt < 0) bt = y; bb = y; }
          if (bt < 0) { bt = hi; bb = lo; }
        }
        const isUp = up >= dn;
        candles.push({
          i: slot,
          x: bx + plot.x0,
          h: hi + plot.y0, l: lo + plot.y0,
          o: (isUp ? bb : bt) + plot.y0,
          c: (isUp ? bt : bb) + plot.y0,
          up: isUp
        });
      }
      center = bx + pitch; slot++;
    }

    // 고립된 작은 점(그려둔 선의 잔여 픽셀) 제거
    const ranges = candles.map(c => c.l - c.h).sort((a, b) => a - b);
    const mr = Math.max(3, ranges[Math.floor(ranges.length / 2)] || 3);
    const kept = candles.filter((c, k) => {
      if (c.l - c.h > Math.max(4, 1.2 * mr)) return true;
      const nb = [candles[k - 1], candles[k + 1], candles[k - 2], candles[k + 2]].filter(Boolean);
      if (!nb.length) return true;
      const top = Math.min(...nb.map(b => b.h)) - 2 * mr, bot = Math.max(...nb.map(b => b.l)) + 2 * mr;
      return c.h >= top && c.l <= bot;
    });

    // 시간적으로 동떨어진 조각(아이콘 등) 제거: 앞뒤 4슬롯 안에 다른 봉이 없으면 제외
    const final = [];
    let cluster = [];
    const flush = () => { if (cluster.length >= 4) final.push(...cluster); cluster = []; };
    kept.forEach((c, k) => { if (k && c.i - kept[k - 1].i > 4) flush(); cluster.push(c); });
    flush();

    return { layout, plot, pitch, scheme: m.scheme, candles: final };
  }

  const api = { detectLayout, extractCandles, detectBackground, rgb2hsv };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MoesanExtract = api;
})(typeof window !== 'undefined' ? window : globalThis);
