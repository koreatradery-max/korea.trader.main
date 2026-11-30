/* =========================================================
   뫼산(山) 매매법 판별 엔진
   ---------------------------------------------------------
   [공통]
   1. 모든 시간봉 사용 가능, 봉 수가 많을수록 확률↑
   2. 고점에서 하락한 뒤 횡보하는 종목이 대상 (상승 중인 종목 X)
   3. 매물대(박스권을 만든 구간)가 너무 적으면 확률↓
   4. 추세선은 최고점과 그 아래 고점을 잇는 "하락 추세선"만 사용
      - 고점이 2개/3개/여러 개일 때 각도를 보고 어떤 고점을 이을지 판단
   [산박] 하락 추세선 + 고점 2~3개 이후 박스 형성
      - 박스: 하단 = 첫 번째 저점, 상단 = 그 이후 반등 고점
      - 매수: 박스 하단 2번째 터치(쌍바닥)
      - 손절: 박스 하단 이탈 즉시 or 밑꼬리 감안 하단 -1~3%
   [돌산] 하락 추세선을 강하게 돌파 → 추세선 리테스트에서 분할 매수
      - 손절(기본값): 추세선 아래로 종가 재이탈
   [익절] 추세선을 만든 고점들 = 유동성 자리 → 낮은 고점부터 1·2·3차 분할 매도
   내부 좌표: u = -y(픽셀). u가 클수록 가격이 높음.
   ========================================================= */
(function (root) {
  'use strict';

  const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function analyze(candles, opts) {
    opts = opts || {};
    const n = candles.length;
    if (n < 25) return { ok: false, reason: '인식된 봉이 너무 적어요 (' + n + '개). 차트를 더 넓게 캡처해 주세요.' };

    const I = candles.map(c => c.i);
    const H0 = candles.map(c => -c.h), L0 = candles.map(c => -c.l);
    const O = candles.map(c => -c.o), C = candles.map(c => -c.c);
    const BT = O.map((o, k) => Math.max(o, C[k])), BB = O.map((o, k) => Math.min(o, C[k]));

    // 비정상적으로 긴 꼬리(상장일 스파이크 등)는 몸통 기준으로 잘라서 사용
    const mr = Math.max(1, median(H0.map((h, k) => h - L0[k])));
    const H = H0.slice(), L = L0.slice();
    for (let k = 0; k < n; k++) {
      if (H0[k] - L0[k] <= 12 * mr) continue;
      const nb = [k - 2, k - 1, k + 1, k + 2].filter(j => j >= 0 && j < n && H0[j] - L0[j] <= 12 * mr);
      if (!nb.length) continue;
      H[k] = Math.min(H0[k], Math.max(...nb.map(j => H0[j])) + 2 * mr);
      L[k] = Math.max(L0[k], Math.min(...nb.map(j => L0[j])) - 2 * mr);
    }

    let hi = -Infinity, lo = Infinity, g = 0;
    for (let k = 0; k < n; k++) { if (H[k] > hi) { hi = H[k]; g = k; } if (L[k] < lo) lo = L[k]; }
    const R = Math.max(1, hi - lo);

    const calibrated = typeof opts.price === 'function';
    const P = u => calibrated ? opts.price(-u) : 100 + (u - lo) / R * 100;
    const uOf = p => (calibrated && opts.inv) ? -opts.inv(p) : lo + (p - 100) / 100 * R;

    // ---------- 피벗 ----------
    function pivots(arr, k, isHigh) {
      const out = [];
      const needRight = Math.max(1, Math.ceil(k / 2));
      for (let i = 0; i < n; i++) {
        if (n - 1 - i < needRight) continue;
        let ok = true;
        for (let j = Math.max(0, i - k); j <= Math.min(n - 1, i + k); j++) {
          if (j === i) continue;
          if (isHigh ? (arr[j] > arr[i] || (j < i && arr[j] === arr[i])) : (arr[j] < arr[i] || (j < i && arr[j] === arr[i]))) { ok = false; break; }
        }
        if (ok) out.push(i);
      }
      return out;
    }
    const kBig = Math.max(3, Math.round(n / 25));
    const ks = Math.max(2, Math.round(n / 70));
    const kb = Math.max(2, Math.round(n / 100));
    const PH = pivots(H, ks, true), PHbig = pivots(H, kBig, true);
    const PHb = pivots(H, kb, true), PLb = pivots(L, kb, false);

    // ---------- 하락 추세선 후보 ----------
    const tolB = 0.012 * R, tolW = 0.025 * R;
    const starts = [g];
    PHbig.slice().sort((a, b) => H[b] - H[a]).slice(0, 5).forEach(s => { if (!starts.includes(s)) starts.push(s); });
    const lines = [];
    for (const s of starts) {
      if (s > n * 0.8) continue;
      for (const e of PH) {
        if (e <= s + ks || H[e] >= H[s] - 0.04 * R) continue;
        const slope = (H[e] - H[s]) / (I[e] - I[s]);
        const line = j => H[s] + slope * (I[j] - I[s]);
        let ok = true, viol = 0;
        for (let j = s + 1; j < e; j++) {
          if (BT[j] > line(j) + tolB) { ok = false; break; }
          if (H[j] > line(j) + tolW) viol++;
        }
        if (!ok || viol > 2) continue;
        let b = -1;
        for (let j = e + 1; j < n; j++) if (C[j] > line(j) + tolB * 1.5) { b = j; break; }
        const endT = b < 0 ? n - 1 : b - 1;
        let tc = [];
        for (const p of PH) {
          if (p < s || p > endT) continue;
          const d = line(p) - H[p];
          if (d <= 0.03 * R && d >= -tolW) tc.push(p);
        }
        if (!tc.includes(s)) tc.push(s);
        if (!tc.includes(e)) tc.push(e);
        tc.sort((a, b2) => a - b2);
        const merged = [];
        for (const p of tc) {
          const last = merged[merged.length - 1];
          if (last != null && p - last < 2 * ks) {
            if (Math.abs(line(p) - H[p]) < Math.abs(line(last) - H[last]) && last !== s && last !== e) merged[merged.length - 1] = p;
          } else merged.push(p);
        }
        // 봉우리 사이에는 실제 하락(골짜기)이 있어야 별개의 고점
        tc = merged.filter((p, idx) => {
          if (idx === 0) return true;
          const prev = merged[idx - 1];
          let mn = Infinity; for (let j = prev; j <= p; j++) mn = Math.min(mn, L[j]);
          return (Math.min(H[prev], H[p]) - mn) > 0.06 * R;
        });
        const T = tc.length;
        if (T < 2) continue;
        const span = (I[endT] - I[s]) / Math.max(1, I[n - 1] - I[0]);
        const score = T * 10 + span * 10 + (s === g ? 8 : 0) - viol * 3;
        lines.push({ s, e, slope, a: H[s], i0: I[s], b, endT, touches: tc, T, viol, score });
      }
    }
    lines.sort((x, y) => y.score - x.score);
    const minBars = Math.max(5, Math.round(n * 0.035));

    // ---------- 박스권(매물대) ----------
    // 조건
    //  1) 추세선 고점을 찍고 "하락한 구간"에서 만든 박스 (박스 직전 고점 = 그 추세선 고점, 사이에 다른 고점 X)
    //  2) 하락 폭에 비해 좁은 횡보 (박스 높이 ≤ 직전 고점~하단 하락폭의 40%)
    //  3) 박스는 반드시 하락 추세선 아래
    //  4) 박스가 시작된 뒤 다시 추세선 고점을 찍으면 안 됨 (돌파 직전 박스 상단 터치만 허용)
    function boxFor(l) {
      const lj = j => l.a + l.slope * (I[j] - l.i0);
      const boxes = [];
      const peaks = l.T <= 2 ? l.touches : l.touches.slice(1);
      for (const p of peaks) {
        const nextTouch = l.touches.find(q => q > p);
        let tried = 0;
        for (const L1 of PLb) {
          if (L1 <= p) continue;
          if (nextTouch != null && L1 >= nextTouch) break;
          if (++tried > 20) break;
          if (H[p] - L[L1] < 0.08 * R) continue;
          // 하락 구간의 바닥이어야 함: 고점~L1 사이에 더 낮은 저점이 없어야
          let mnBefore = Infinity; for (let j = p; j < L1; j++) mnBefore = Math.min(mnBefore, L[j]);
          if (mnBefore < L[L1] - 0.01 * R) continue;
          const bottom = L[L1];
          // 상단 = 첫 저점 이후 반등 고점(하단을 다시 찾아오기 전까지의 몸통 최고점)
          let top = -Infinity, R1 = null;
          for (let j = L1 + 1; j < n; j++) {
            if (BT[j] > top) { top = BT[j]; R1 = j; }
            if (j > L1 + kb && top - bottom > 0.015 * R && L[j] <= bottom + 0.3 * (top - bottom)) break;
            if (C[j] < bottom - 0.03 * R) break;
          }
          if (!(top > bottom + 0.015 * R)) continue;
          const bh = top - bottom;
          if (bh > 0.4 * (H[p] - bottom)) continue;            // 하락폭 대비 좁은 횡보만
          const tol = Math.max(0.2 * bh, 0.006 * R);
          const tolDown = Math.max(0.35 * bh, 0.015 * R);       // 밑꼬리·소폭 이탈은 하단 터치로 인정
          let E = n - 1, brk = null;
          for (let j = L1 + 1; j < n; j++) {
            if (C[j] < bottom - tolDown) { E = j - 1; brk = 'down'; break; }
            if (C[j] > top + tol) { E = j - 1; brk = 'up'; break; }
          }
          const bars = E - L1 + 1;
          if (bars < minBars) continue;
          const tolB2 = 0.012 * R;
          if (top > lj(L1) - tolB2) continue;
          let cross = E;
          for (let j = L1; j <= E; j++) if (lj(j) < top - tolB2) { cross = j; break; }
          if (cross - L1 < 0.6 * (E - L1)) continue;
          if (l.touches.some(q => q > L1 && (q < L1 + 0.8 * (E - L1) || q > E + Math.max(3, 0.2 * (E - L1))))) continue;   // 돌파 직전·직후 박스 상단 터치만 허용
          boxes.push({ peak: p, L1, R1, E, bottom, top, bh, tol, brk, bars });
        }
      }
      boxes.sort((x, y) => {
        const ax = (x.E === n - 1 || x.brk === 'up') ? 1 : 0, ay = (y.E === n - 1 || y.brk === 'up') ? 1 : 0;
        if (ax !== ay) return ay - ax;
        return y.bars - x.bars;
      });
      return boxes[0] || null;
    }

    // 추세선 후보마다 박스를 찾아 함께 평가 (박스 있는 추세선 우선)
    const uniq = [];
    for (const l of lines) {
      const sig = l.s + ':' + l.touches.join(',');
      if (uniq.some(u => u.sig === sig || (u.s === l.s && Math.abs(u.slope - l.slope) < Math.abs(l.slope) * 0.06))) continue;
      l.sig = sig; uniq.push(l);
      if (uniq.length >= 12) break;
    }
    uniq.forEach(l => {
      l.box = boxFor(l);
      l.score2 = l.score + (l.box ? 20 + Math.min(10, l.box.bars / n * 60) : 0);
    });
    uniq.sort((x, y) => y.score2 - x.score2);
    uniq.length = Math.min(uniq.length, 5);
    const pick = clamp(opts.trendIndex | 0, 0, Math.max(0, uniq.length - 1));
    const tr = uniq[pick] || null;
    const lineAt = tr ? (i => tr.a + tr.slope * (i - tr.i0)) : null;   // i = 슬롯 인덱스(실수 허용)
    const lineJ = j => lineAt(I[j]);
    const box = tr ? tr.box : null;

    if (box) {
      const { L1, E, bottom, top, bh } = box;
      const near = 0.22 * bh;
      const bt = [];
      for (const q of PLb.concat([L1, n - 1, n - 2])) {
        if (q < L1 || q > E) continue;
        if (L[q] > bottom + near) continue;
        if (bt.includes(q)) continue;
        bt.push(q);
      }
      bt.sort((a, b) => a - b);
      const bottoms = [];
      for (const q of bt) {
        const last = bottoms[bottoms.length - 1];
        if (last == null) { bottoms.push(q); continue; }
        let mx = -Infinity; for (let j = last; j <= q; j++) mx = Math.max(mx, H[j]);
        if (mx >= bottom + 0.4 * bh && q - last >= 2) bottoms.push(q);
      }
      const tops = [];
      for (const q of PHb) {
        if (q <= L1 || q > E) continue;
        if (H[q] < top - near) continue;
        const last = tops[tops.length - 1];
        if (last != null) { let mn = Infinity; for (let j = last; j <= q; j++) mn = Math.min(mn, L[j]); if (mn > top - 0.4 * bh) continue; }
        tops.push(q);
      }
      box.bottoms = bottoms; box.tops = tops;
    }

    // ---------- 가격 정보 ----------
    const cur = n - 1, curU = C[cur];
    const peaksAsc = tr ? tr.touches.filter(p => !box || H[p] > box.top + 0.5 * box.bh).sort((a, b) => H[a] - H[b]) : [];
    const targets = peaksAsc.slice(0, 3).map((p, k) => ({ idx: p, i: I[p], u: H[p], price: P(H[p]), label: (k + 1) + '차 매도' }));

    // ---------- 산박 ----------
    const sanbak = { stage: 'none', text: '', entry: null, stop: null };
    if (!tr) sanbak.text = '하락 추세선을 찾지 못했어요';
    else if (!box) sanbak.text = '추세선 아래 박스권(매물대)이 아직 없어요';
    else {
      const bp = P(box.bottom);
      sanbak.stopPrice = { s1: bp * 0.99, s2: bp * 0.98, s3: bp * 0.97 };
      sanbak.stop = { i: I[box.L1], u: box.bottom, price: bp * 0.98 };
      if (box.bottoms.length >= 2) {
        const q = box.bottoms[1];
        sanbak.entry = { idx: q, i: I[q], u: L[q], price: bp };
      }
      if (box.brk === 'down') { sanbak.stage = 'invalid'; sanbak.text = '박스 하단을 이탈했어요 → 손절/무효 구간'; }
      else if (box.brk === 'up') {
        sanbak.stage = box.bottoms.length >= 2 ? 'done' : 'missed';
        sanbak.text = box.bottoms.length >= 2 ? '하단 2번째 터치 매수 후 박스 상단 돌파 → 분할 매도 구간 체크' : '하단 2번째 터치 없이 박스 상단을 돌파했어요';
      } else if (box.bottoms.length >= 2) {
        const nearBottom = curU <= box.bottom + 0.35 * box.bh;
        sanbak.stage = nearBottom ? 'buy' : 'hold';
        sanbak.text = nearBottom ? '지금이 매수 구간: 박스 하단 2번째 터치(쌍바닥) 자리' : '하단 2번째 터치 매수 신호 발생 → 박스 안에서 진행 중';
      } else {
        sanbak.stage = 'wait';
        sanbak.text = '대기: 박스 하단 2번째 터치를 기다리는 중 (매수 예정가 ≈ 하단)';
      }
    }

    // ---------- 돌산 ----------
    const dolsan = { stage: 'none', text: '', breakout: null, retest: null };
    if (!tr) dolsan.text = '하락 추세선을 찾지 못했어요';
    else if (tr.b < 0) {
      dolsan.stage = 'wait';
      dolsan.text = '대기: 아직 추세선 돌파 전 (현재 추세선 ≈ ' + fmt(P(lineJ(cur))) + ')';
    } else {
      const b = tr.b;
      let strong = 0; for (let j = b; j <= Math.min(n - 1, b + 3); j++) strong = Math.max(strong, C[j] - lineJ(j));
      dolsan.breakout = { idx: b, i: I[b], u: H[b], price: P(C[b]), strong: strong >= 0.02 * R };
      const maxR = Math.max(10, Math.round(n * 0.15));
      let r = -1, failed = -1;
      for (let j = b + 1; j < Math.min(n, b + 1 + maxR); j++) {
        if (L[j] <= lineJ(j) + 0.02 * R) {
          if (C[j] >= lineJ(j) - 0.03 * R) r = j; else failed = j;
          break;
        }
      }
      if (r >= 0) {
        dolsan.retest = { idx: r, i: I[r], u: lineJ(r), price: P(lineJ(r)) };
        dolsan.stop = { price: P(lineJ(r)) * 0.97, rule: '추세선 아래 종가 재이탈' };
        let failAfter = false;
        for (let j = r + 1; j < n; j++) if (C[j] < lineJ(j) - 0.03 * R) { failAfter = true; break; }
        if (failAfter) { dolsan.stage = 'invalid'; dolsan.text = '리테스트 후 추세선 아래로 다시 이탈 → 손절/무효'; }
        else if (cur - r <= Math.max(3, Math.round(n * 0.03))) { dolsan.stage = 'buy'; dolsan.text = '지금이 매수 구간: 돌파 후 추세선 리테스트 → 분할 매수'; }
        else { dolsan.stage = 'done'; dolsan.text = '리테스트 매수 완료 → 고점(유동성 자리) 분할 매도 체크'; }
      } else if (failed >= 0) {
        dolsan.stage = 'invalid'; dolsan.text = '돌파 후 추세선 아래로 다시 내려왔어요 (가짜 돌파)';
      } else if (cur - b > maxR || C[cur] - lineJ(cur) > 0.2 * R) {
        dolsan.stage = 'ran'; dolsan.text = '리테스트 없이 상승했어요 → 추격 매수 대신 다음 리테스트/고점 매도 체크';
      } else {
        dolsan.stage = 'wait-retest';
        dolsan.text = '돌파 완료 → 리테스트 대기 (추세선 ≈ ' + fmt(P(lineJ(cur))) + ' 부근 분할 매수)';
      }
    }

    // ---------- 점수 ----------
    const items = [];
    // 1) 하락 추세선
    let s1 = 0;
    if (tr) s1 = clamp((tr.T >= 4 ? 25 : tr.T === 3 ? 21 : 14) - tr.viol * 3, 0, 25);
    items.push({ key: 'trend', name: '하락 추세선', max: 25, score: s1,
      note: tr ? `고점 ${tr.T}개를 잇는 하락 추세선${tr.viol ? ` (꼬리 이탈 ${tr.viol}회)` : ''}` : '하락 추세선 없음' });
    // 2) 선행 하락
    const baseU = box ? box.bottom : (() => { let m = Infinity; for (let j = g; j < n; j++) m = Math.min(m, L[j]); return m; })();
    // 추세선 돌파 이후의 급등은 뫼산 패턴의 "결과"이므로 하락 판단은 추세선 시작 고점 기준
    const hiRef = tr ? H[tr.s] : hi;
    const drop = clamp(1 - P(baseU) / P(hiRef), 0, 0.99);
    const recentTop = g > n * 0.78 && !(tr && tr.b >= 0 && g > tr.b);
    let s2 = recentTop ? 0 : clamp(Math.round(15 * drop / 0.5), 0, 15);
    items.push({ key: 'drop', name: '고점 대비 하락 후 횡보', max: 15, score: s2,
      note: recentTop ? '최고점이 최근이라 상승 중인 차트예요' : `최고점 대비 약 ${(drop * 100).toFixed(0)}% 하락${calibrated ? '' : ' (가격 미보정 추정치)'}` });
    // 3) 박스권/매물대
    let s3 = 0, n3 = '박스권 없음';
    if (box) {
      s3 = Math.min(13, Math.round(13 * box.bars / Math.max(1, n * 0.12)));
      s3 += box.bottoms.length >= 2 ? 7 : box.bottoms.length === 1 ? 3 : 0;
      s3 += box.tops.length >= 2 ? 5 : box.tops.length === 1 ? 2 : 0;
      n3 = `매물대 ${box.bars}봉 · 하단 터치 ${box.bottoms.length}회 · 상단 터치 ${box.tops.length}회`;
    }
    items.push({ key: 'box', name: '박스권(매물대)', max: 25, score: s3, note: n3 });
    // 4) 추세선-박스 위치
    let s4 = 0, n4 = '-';
    if (tr && box) {
      const under = box.top <= lineJ(box.L1) + box.tol;
      const conv = (lineJ(box.E) - box.top) <= 1.8 * box.bh;
      s4 = (under ? 5 : 0) + (conv ? 5 : 0);
      n4 = (under ? '박스가 추세선 아래' : '박스가 추세선 위') + ' · ' + (conv ? '추세선이 박스로 수렴' : '추세선과 박스 거리 멂');
    }
    items.push({ key: 'pos', name: '추세선·박스 위치', max: 10, score: s4, note: n4 });
    // 5) 봉 수
    const s5 = n >= 300 ? 10 : n >= 150 ? 8 : n >= 80 ? 6 : n >= 40 ? 4 : 2;
    items.push({ key: 'bars', name: '봉 수(데이터량)', max: 10, score: s5, note: `인식된 봉 ${n}개` });

    const stageScore = { sanbak: { buy: 15, hold: 13, done: 13, wait: 9, missed: 6, invalid: 2, none: 0 }, dolsan: { buy: 15, done: 13, 'wait-retest': 11, ran: 8, wait: 5, invalid: 2, none: 0 } };
    const base = s1 + s2 + s3 + s4 + s5;
    const sb = stageScore.sanbak[sanbak.stage] || 0, ds = stageScore.dolsan[dolsan.stage] || 0;
    const sanbakScore = clamp(base + sb, 0, 100);
    // 돌산은 박스가 필수는 아니므로 박스 점수 일부를 추세선 돌파 강도로 대체
    const dolBase = s1 + s2 + Math.max(s3, dolsan.breakout ? (dolsan.breakout.strong ? 18 : 12) : 0) + s4 + s5;
    const dolsanScore = clamp(dolBase + ds, 0, 100);
    const best = sanbakScore >= dolsanScore ? 'sanbak' : 'dolsan';
    const similarity = Math.max(sanbakScore, dolsanScore);

    // ---------- 예상 작도 ----------
    const projection = buildProjection();
    function buildProjection() {
      if (!tr) return null;
      const lastI = I[cur];
      const step = Math.max(3, Math.round((I[cur] - I[0]) * 0.03));
      const above = targets.filter(t => t.u > curU + 0.01 * R);
      const tgt = above.length ? above[0] : { u: Math.max(hi, curU + 0.2 * R) };
      const pts = [[lastI, curU]];
      if (box && box.brk == null && tr.b < 0) {
        let iNow = lastI;
        if (box.bottoms.length < 2 || curU > box.bottom + 0.35 * box.bh) { iNow += step; pts.push([iNow, box.bottom + 0.06 * box.bh]); }
        let iC = tr.slope < 0 ? tr.i0 + (box.top - tr.a) / tr.slope : iNow + 2 * step;
        iC = Math.max(iC, iNow + step);
        if (iC - lastI > (I[cur] - I[0]) * 0.6) iC = iNow + 2 * step;
        pts.push([iC, Math.max(lineAt(iC), box.top) + 0.4 * box.bh]);
        pts.push([iC + step, lineAt(iC + step) + 0.05 * box.bh]);
        pts.push([iC + 3 * step, tgt.u]);
        return { pts, kind: 'sanbak' };
      }
      if (tr.b >= 0 && dolsan.stage === 'wait-retest') {
        pts.push([lastI + step, lineAt(lastI + step) + 0.01 * R]);
        pts.push([lastI + 3 * step, tgt.u]);
        return { pts, kind: 'dolsan' };
      }
      if (['buy', 'done', 'ran'].includes(dolsan.stage) || sanbak.stage === 'done') {
        if (!above.length) return null;
        pts.push([lastI + 2 * step, tgt.u]);
        return { pts, kind: 'target' };
      }
      if (dolsan.stage === 'invalid' || sanbak.stage === 'invalid') return null;
      if (tr.b < 0) {
        // 박스 없이 추세선 아래: 추세선 돌파 → 리테스트 → 목표
        const iC = lastI + 2 * step;
        pts.push([iC, lineAt(iC) + 0.03 * R]);
        pts.push([iC + step, lineAt(iC + step)]);
        pts.push([iC + 3 * step, tgt.u]);
        return { pts, kind: 'dolsan' };
      }
      return null;
    }

    return {
      ok: true, n, calibrated,
      bars: { I, H, L, O, C, H0, L0 },
      hi, lo, R, g,
      trend: tr ? { ...tr, aPrice: P(tr.a) } : null,
      trendCandidates: uniq.map((l, k) => ({ k, T: l.T, startIdx: l.s, score: Math.round(l.score) })),
      trendIndex: pick,
      lineAt,
      box, sanbak, dolsan, targets, projection,
      items, sanbakScore, dolsanScore, best, similarity,
      grade: similarity >= 80 ? '매우 높음' : similarity >= 60 ? '높음' : similarity >= 40 ? '보통' : '낮음',
      price: P, uOf,
      checks: [
        { name: '시간봉·봉 수', pass: n >= 80, text: `봉 ${n}개 ${n >= 150 ? '(충분)' : n >= 80 ? '(보통)' : '(적음 - 더 긴 기간 권장)'}` },
        { name: '고점에서 하락 후 횡보', pass: !recentTop && drop >= 0.25 && !!box, text: recentTop ? '최근 고점 → 상승 중' : `하락 ${(drop * 100).toFixed(0)}%${box ? ' · 횡보 박스 있음' : ' · 횡보 박스 없음'}` },
        { name: '매물대(박스권)', pass: !!box && box.bars >= minBars * 2, text: box ? `${box.bars}봉` : '없음' },
        { name: '하락 추세선', pass: !!tr && tr.T >= 2, text: tr ? `고점 ${tr.T}개 연결` : '없음' }
      ]
    };
  }

  function fmt(p) {
    if (p == null || !isFinite(p)) return '-';
    const a = Math.abs(p);
    if (a >= 1000) return Math.round(p).toLocaleString('ko-KR');
    if (a >= 100) return p.toFixed(1);
    if (a >= 1) return p.toFixed(2);
    if (a >= 0.01) return p.toFixed(4);
    return p.toPrecision(4);
  }

  const api = { analyze, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MoesanAnalyze = api;
})(typeof window !== 'undefined' ? window : globalThis);
