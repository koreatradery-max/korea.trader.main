/* =========================================================
   뫼산 차트 분석기 - 작도(렌더링)
   1) renderUnified : 추출한 봉으로 통일된 다크 디자인 차트를 새로 그림
   2) renderOverlay : 원본 이미지 위에 같은 작도를 그림
   ========================================================= */
(function (root) {
  'use strict';

  const FONT = '"Pretendard", "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  const COL = {
    bg: '#0b0e14', grid: '#1a2030', axis: '#7d8597', text: '#e6e9f0',
    up: '#26a69a', down: '#ef5350',
    trend: '#ffffff', peak: '#ff9800', box: '#facc15',
    buy: '#22c55e', stop: '#ef4444', sell: '#a3a9b8', proj: '#38bdf8', dol: '#c084fc'
  };

  function fmt(p) { return root.MoesanAnalyze ? root.MoesanAnalyze.fmt(p) : String(p); }

  function tag(ctx, text, x, y, opt) {
    opt = opt || {};
    const s = opt.scale || 1;
    ctx.save();
    ctx.font = `800 ${Math.round((opt.size || 15) * s)}px ${FONT}`;
    const padX = 8 * s, h = (opt.size || 15) * s + 10 * s;
    const lines = String(text).split('\n');
    const w = Math.max(...lines.map(t => ctx.measureText(t).width)) + padX * 2;
    const H = h + (lines.length - 1) * ((opt.size || 15) * s + 4 * s);
    let bx = x, by = y;
    if (opt.align === 'center') bx = x - w / 2;
    if (opt.align === 'right') bx = x - w;
    if (opt.valign === 'bottom') by = y - H;
    if (opt.valign === 'middle') by = y - H / 2;
    const clampY = v => opt.bounds ? Math.max(opt.bounds.y0 + 2, Math.min(opt.bounds.y1 - H - 2, v)) : v;
    if (opt.bounds) {
      bx = Math.max(opt.bounds.x0 + 2, Math.min(opt.bounds.x1 - w - 2, bx));
      by = clampY(by);
    }
    // 글자 겹침 방지: 이미 그린 라벨과 겹치면 위·아래로 조금씩 옮겨서 빈자리에 배치
    if (opt.avoid) {
      const gap = 4 * s, step = H + gap;
      const hit = y => opt.avoid.some(r => bx < r.x + r.w + gap && bx + w + gap > r.x && y < r.y + r.h + gap && y + H + gap > r.y);
      let best = by;
      if (hit(by)) {
        for (let k = 1; k <= 12; k++) {
          const up = clampY(by - k * step), dn = clampY(by + k * step);
          if (!hit(up)) { best = up; break; }
          if (!hit(dn)) { best = dn; break; }
        }
      }
      by = best;
      opt.avoid.push({ x: bx, y: by, w, h: H });
    }
    ctx.fillStyle = opt.bg || 'rgba(42,46,57,0.92)';
    roundRect(ctx, bx, by, w, H, 5 * s); ctx.fill();
    if (opt.border) { ctx.strokeStyle = opt.border; ctx.lineWidth = 1.5 * s; ctx.stroke(); }
    ctx.fillStyle = opt.color || '#fff';
    ctx.textBaseline = 'middle';
    lines.forEach((t, k) => ctx.fillText(t, bx + padX, by + h / 2 + k * ((opt.size || 15) * s + 4 * s)));
    ctx.restore();
    return { x: bx, y: by, w, h: H };
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function arrowHead(ctx, x1, y1, x2, y2, size) {
    const a = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - size * Math.cos(a - 0.45), y2 - size * Math.sin(a - 0.45));
    ctx.lineTo(x2 - size * Math.cos(a + 0.45), y2 - size * Math.sin(a + 0.45));
    ctx.closePath(); ctx.fill();
  }

  /* 공통 작도. X(i): 슬롯 인덱스 → px, Y(u): 내부 좌표 → px, area: 그리기 영역 */
  function drawAnnotations(ctx, A, X, Y, area, s, show, placed) {
    show = show || {};
    placed = placed || [];
    const { bars } = A;
    const I = bars.I;
    const P = A.price;
    const lastI = I[I.length - 1];
    const bounds = area;
    ctx.save();
    ctx.beginPath(); ctx.rect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0); ctx.clip();

    // ① 분할 매도 라인(유동성 자리)
    if (show.sell !== false && A.targets.length) {
      A.targets.forEach(t => {
        const y = Y(t.u);
        ctx.strokeStyle = COL.sell; ctx.lineWidth = 1.3 * s; ctx.setLineDash([7 * s, 5 * s]);
        ctx.beginPath(); ctx.moveTo(X(t.i), y); ctx.lineTo(area.x1, y); ctx.stroke();
        ctx.setLineDash([]);
        tag(ctx, `${t.label} ${fmtP(A, P(t.u))}`, area.x1 - 6 * s, y - 4 * s, { avoid: placed, scale: s, size: 12, align: 'right', valign: 'bottom', bg: 'rgba(30,34,45,0.9)', color: '#d6dae3', bounds });
      });
    }

    // ② 하락 추세선 + 고점
    if (A.trend) {
      const t = A.trend;
      const iEnd = X.maxI != null ? X.maxI : lastI + 30;
      ctx.strokeStyle = COL.trend; ctx.lineWidth = 3 * s; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(X(t.i0), Y(t.a)); ctx.lineTo(X(iEnd), Y(A.lineAt(iEnd))); ctx.stroke();
      t.touches.forEach((p, k) => {
        const cx = X(I[p]), cy = Y(bars.H[p]);
        const r = 26 * s;
        ctx.fillStyle = 'rgba(255,152,0,0.22)'; ctx.strokeStyle = COL.peak; ctx.lineWidth = 2.2 * s;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        tag(ctx, `고점 ${k + 1}`, cx + r * 0.6, cy - r - 6 * s, { avoid: placed, scale: s, size: 16, valign: 'bottom', bounds });
      });
    }

    // ③ 박스권(매물대)
    const B = A.box;
    if (B) {
      const x0 = X(I[B.L1]) - 4 * s;
      const x1 = B.E === I.length - 1 ? X(lastI) + 10 * s : X(I[B.E]) + 4 * s;
      const y0 = Y(B.top), y1 = Y(B.bottom);
      ctx.fillStyle = 'rgba(250,204,21,0.07)'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = COL.box; ctx.lineWidth = 2.4 * s; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      tag(ctx, `박스권 · 매물대 ${B.bars}봉`, x0, y0 - 8 * s, { avoid: placed, scale: s, size: 14, valign: 'bottom', bounds });

      // 산박 손절 구간 (하단 -1% ~ -3%)
      if (show.stop !== false && A.sanbak.stopPrice && A.calibrated) {
        const pb = P(B.bottom);
        const u1 = A.uOf(pb * 0.99), u2 = A.uOf(pb * 0.98), u3 = A.uOf(pb * 0.97);
        ctx.fillStyle = 'rgba(239,68,68,0.12)';
        ctx.fillRect(x0, Y(u1), (area.x1 - x0), Y(u3) - Y(u1));
        ctx.strokeStyle = COL.stop; ctx.lineWidth = 1.6 * s; ctx.setLineDash([6 * s, 4 * s]);
        ctx.beginPath(); ctx.moveTo(x0, Y(u2)); ctx.lineTo(area.x1, Y(u2)); ctx.stroke(); ctx.setLineDash([]);
        tag(ctx, `산박 손절 ${fmtP(A, pb * 0.98)} (하단 -2%, 범위 -1~3%)`, area.x1 - 6 * s, Y(u3) + 4 * s, { avoid: placed, scale: s, size: 12, align: 'right', bg: 'rgba(127,29,29,0.92)', bounds });
      } else if (show.stop !== false && A.sanbak.stopPrice) {
        ctx.strokeStyle = COL.stop; ctx.lineWidth = 1.6 * s; ctx.setLineDash([6 * s, 4 * s]);
        const uS = B.bottom - 0.06 * B.bh - 0.004 * A.R;
        ctx.beginPath(); ctx.moveTo(x0, Y(uS)); ctx.lineTo(area.x1, Y(uS)); ctx.stroke(); ctx.setLineDash([]);
        tag(ctx, '산박 손절: 박스 하단 -1~3%', area.x1 - 6 * s, Y(uS) + 4 * s, { avoid: placed, scale: s, size: 12, align: 'right', bg: 'rgba(127,29,29,0.92)', bounds });
      }

      // 하단 터치 표시
      B.bottoms.forEach((q, k) => {
        const cx = X(I[q]), cy = Y(bars.L[q]);
        ctx.fillStyle = k === 1 ? COL.buy : 'rgba(34,197,94,0.55)';
        ctx.beginPath(); ctx.arc(cx, cy + 9 * s, (k === 1 ? 6 : 4) * s, 0, Math.PI * 2); ctx.fill();
      });
      if (A.sanbak.entry) {
        const e = A.sanbak.entry;
        const cx = X(e.i), cy = Y(e.u) + 14 * s;
        ctx.strokeStyle = COL.buy; ctx.fillStyle = COL.buy; ctx.lineWidth = 3 * s;
        ctx.beginPath(); ctx.moveTo(cx, cy + 46 * s); ctx.lineTo(cx, cy + 4 * s); ctx.stroke();
        arrowHead(ctx, cx, cy + 46 * s, cx, cy, 12 * s);
        tag(ctx, `산박 매수 (하단 2번째 터치)\n≈ ${fmtP(A, e.price)}`, cx, cy + 52 * s, { avoid: placed, scale: s, size: 14, align: 'center', bg: 'rgba(20,83,45,0.95)', border: COL.buy, bounds });
      } else if (A.sanbak.stage === 'wait') {
        const x1b = X(lastI) + 10 * s;
        ctx.fillStyle = 'rgba(34,197,94,0.14)';
        ctx.fillRect(x0, Y(B.bottom + 0.18 * B.bh), x1b - x0, Y(B.bottom) - Y(B.bottom + 0.18 * B.bh));
        tag(ctx, `산박 매수 대기 구간 ≈ ${fmtP(A, P(B.bottom))}`, x1b, Y(B.bottom) + 8 * s, { avoid: placed, scale: s, size: 13, align: 'right', bg: 'rgba(20,83,45,0.95)', border: COL.buy, bounds });
      }
    }

    // ④ 돌산: 돌파 · 리테스트
    const D = A.dolsan;
    if (D.breakout) {
      const b = D.breakout;
      const cx = X(b.i), cy = Y(bars.H[b.idx]);
      tag(ctx, D.breakout.strong ? '강한 돌파' : '돌파', cx, cy - 16 * s, { avoid: placed, scale: s, size: 13, align: 'center', valign: 'bottom', bg: 'rgba(88,28,135,0.95)', border: COL.dol, bounds });
    }
    if (D.retest) {
      const r = D.retest;
      const cx = X(r.i), cy = Y(r.u);
      ctx.strokeStyle = COL.dol; ctx.lineWidth = 3 * s;
      ctx.beginPath(); ctx.arc(cx, cy, 11 * s, 0, Math.PI * 2); ctx.stroke();
      tag(ctx, `돌산 매수 (추세선 리테스트)\n≈ ${fmtP(A, r.price)}`, cx + 16 * s, cy + 14 * s, { avoid: placed, scale: s, size: 13, bg: 'rgba(88,28,135,0.95)', border: COL.dol, bounds });
    }

    // ⑤ 예상 작도
    if (show.proj !== false && A.projection) {
      const pts = A.projection.pts.map(([i, u]) => [X(i), Y(u)]);
      ctx.strokeStyle = COL.proj; ctx.fillStyle = COL.proj; ctx.lineWidth = 2.6 * s;
      ctx.setLineDash([9 * s, 7 * s]);
      ctx.beginPath(); pts.forEach(([x, y], k) => k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke();
      ctx.setLineDash([]);
      const L = pts.length;
      if (L >= 2) arrowHead(ctx, pts[L - 2][0], pts[L - 2][1], pts[L - 1][0], pts[L - 1][1], 14 * s);
      const last = pts[L - 1];
      tag(ctx, '예상 경로', last[0] - 6 * s, last[1] - 10 * s, { avoid: placed, scale: s, size: 13, align: 'right', valign: 'bottom', bg: 'rgba(12,74,110,0.95)', border: COL.proj, bounds });
    }
    ctx.restore();
  }

  function fmtP(A, p) { return A.calibrated ? fmt(p) : '-'; }

  /* ---------------- 통일 디자인 ---------------- */
  function renderUnified(canvas, A, meta) {
    meta = meta || {};
    const W = 1600, H = 900;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const s = 1;
    ctx.fillStyle = COL.bg; ctx.fillRect(0, 0, W, H);

    const area = { x0: 20, y0: 78, x1: W - 96, y1: H - 46 };
    const { I, H: Hh, L, O, C } = A.bars;
    const n = I.length;
    // 예상 경로까지 보이도록 오른쪽 여백 확보
    let maxI = I[n - 1] + Math.max(8, Math.round((I[n - 1] - I[0]) * 0.12));
    let uMin = A.lo, uMax = A.hi;
    if (A.projection) A.projection.pts.forEach(([i, u]) => { maxI = Math.max(maxI, i + 4); uMin = Math.min(uMin, u); uMax = Math.max(uMax, u); });
    if (A.box) uMin = Math.min(uMin, A.box.bottom - 0.08 * A.R);
    const pad = (uMax - uMin) * 0.07;
    uMin -= pad; uMax += pad * 1.6;
    const minI = I[0] - 2;
    const X = i => area.x0 + (i - minI) / (maxI - minI) * (area.x1 - area.x0);
    X.maxI = maxI;
    const Y = u => area.y1 - (u - uMin) / (uMax - uMin) * (area.y1 - area.y0);

    // 그리드 + 가격축
    ctx.font = `600 13px ${FONT}`; ctx.textBaseline = 'middle';
    const ticks = 7;
    for (let k = 0; k <= ticks; k++) {
      const u = uMin + (uMax - uMin) * k / ticks;
      const y = Y(u);
      ctx.strokeStyle = COL.grid; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(area.x0, y); ctx.lineTo(area.x1, y); ctx.stroke();
      if (A.calibrated) { ctx.fillStyle = COL.axis; ctx.fillText(fmt(A.price(u)), area.x1 + 10, y); }
    }
    const vstep = Math.max(1, Math.round((maxI - minI) / 8));
    for (let i = Math.ceil(minI / vstep) * vstep; i < maxI; i += vstep) {
      ctx.strokeStyle = COL.grid; ctx.beginPath(); ctx.moveTo(X(i), area.y0); ctx.lineTo(X(i), area.y1); ctx.stroke();
    }
    ctx.strokeStyle = '#2a3142'; ctx.strokeRect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);
    // 미래 구간 음영
    ctx.fillStyle = 'rgba(56,189,248,0.04)';
    ctx.fillRect(X(I[n - 1]) + 4, area.y0, area.x1 - X(I[n - 1]) - 4, area.y1 - area.y0);

    // 캔들
    const bw = Math.max(1, (X(1) - X(0)) * 0.62);
    ctx.save(); ctx.beginPath(); ctx.rect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0); ctx.clip();
    for (let k = 0; k < n; k++) {
      const up = C[k] >= O[k];
      const col = up ? COL.up : COL.down;
      const x = X(I[k]);
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = Math.max(1, bw * 0.16);
      ctx.beginPath(); ctx.moveTo(x, Y(A.bars.H0[k])); ctx.lineTo(x, Y(A.bars.L0[k])); ctx.stroke();
      const y0 = Y(Math.max(O[k], C[k])), y1 = Y(Math.min(O[k], C[k]));
      ctx.fillRect(x - bw / 2, y0, bw, Math.max(1, y1 - y0));
    }
    ctx.restore();
    // 현재가
    const yc = Y(C[n - 1]);
    ctx.strokeStyle = 'rgba(200,200,200,0.35)'; ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(area.x0, yc); ctx.lineTo(area.x1, yc); ctx.stroke(); ctx.setLineDash([]);
    if (A.calibrated) tag(ctx, fmt(A.price(C[n - 1])), area.x1 + 2, yc, { size: 12, valign: 'middle', bg: C[n - 1] >= O[n - 1] ? COL.up : COL.down });

    drawAnnotations(ctx, A, X, Y, area, s, meta.show);

    // 헤더
    ctx.fillStyle = COL.text; ctx.font = `800 26px ${FONT}`; ctx.textBaseline = 'middle';
    const title = (meta.ticker || '차트') + (meta.timeframe ? ' · ' + meta.timeframe : '');
    ctx.fillText(title, 24, 38);
    ctx.font = `600 14px ${FONT}`; ctx.fillStyle = COL.axis;
    ctx.fillText(`뫼산(山) 매매법 분석 · 봉 ${n}개${A.calibrated ? '' : ' · 가격 미보정'}`, 24 + ctx.measureText(title).width * 26 / 14 * 0 + 0, 64);
    const best = A.best === 'sanbak' ? '산박' : '돌산';
    tag(ctx, `뫼산 유사도 ${A.similarity}% · ${best}`, W - 20, 22, { size: 18, align: 'right', bg: A.similarity >= 60 ? 'rgba(20,83,45,0.95)' : 'rgba(42,46,57,0.95)', border: A.similarity >= 60 ? COL.buy : '#4b5563' });
    ctx.font = `700 13px ${FONT}`; ctx.fillStyle = 'rgba(230,233,240,0.35)'; ctx.textAlign = 'left';
    ctx.fillText('STOCK PICK! · 뫼산(山) 매매법 · 투자 판단의 책임은 본인에게 있습니다', 24, H - 20);
    return canvas;
  }

  /* ---------------- 원본 위 작도 ---------------- */
  function renderOverlay(canvas, image, A, ext, meta) {
    meta = meta || {};
    canvas.width = image.naturalWidth || image.width; canvas.height = image.naturalHeight || image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const c = ext.candles;
    const I = c.map(k => k.i), xs = c.map(k => k.x);
    // 슬롯 인덱스 → x 픽셀 (선형 회귀)
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let k = 0; k < c.length; k++) { sx += I[k]; sy += xs[k]; sxx += I[k] * I[k]; sxy += I[k] * xs[k]; }
    const m = (c.length * sxy - sx * sy) / Math.max(1e-9, c.length * sxx - sx * sx), b0 = (sy - m * sx) / c.length;
    const X = i => b0 + m * i;
    const plot = ext.plot;
    X.maxI = (plot.x1 - b0) / m;
    const Y = u => -u;
    const s = Math.max(1, canvas.width / 1600);
    const area = { x0: plot.x0, y0: plot.y0, x1: plot.x1, y1: plot.y1 };
    const placed = [];
    const best = A.best === 'sanbak' ? '산박' : '돌산';
    const badgeArgs = [`뫼산 유사도 ${A.similarity}% · ${best}`, plot.x1 - 10 * s, plot.y0 + 10 * s, { scale: s, size: 18, align: 'right', bg: 'rgba(20,83,45,0.95)', border: COL.buy }];
    const r = tag(ctx, ...badgeArgs); placed.push(r);
    drawAnnotations(ctx, A, X, Y, area, s, meta.show, placed);
    tag(ctx, ...badgeArgs);   // 배지는 맨 위에 다시 그림
    return canvas;
  }

  const api = { renderUnified, renderOverlay, COL };
  root.MoesanRender = api;
})(typeof window !== 'undefined' ? window : globalThis);
