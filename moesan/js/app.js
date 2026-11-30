/* =========================================================
   뫼산 차트 분석기 - 화면 제어
   ========================================================= */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const fmt = MoesanAnalyze.fmt;

  const st = {
    img: null, imgData: null, layout: null, ext: null,
    cal: null, manualCal: null, legend: null,
    plotOverride: null, trendIndex: 0, A: null,
    view: 'unified', mode: null, pickPts: [], drag: null, runId: 0
  };

  /* ---------- 입력 ---------- */
  const drop = $('#drop'), file = $('#file');
  file.addEventListener('change', e => e.target.files[0] && load(e.target.files[0]));
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) load(f); });
  window.addEventListener('paste', e => {
    const it = [...(e.clipboardData || {}).items || []].find(i => i.type.startsWith('image/'));
    if (it) load(it.getAsFile());
  });

  $('#optScheme').addEventListener('change', () => st.img && runExtract());
  $('#optTf').addEventListener('change', () => st.A && draw());
  $('#optTicker').addEventListener('input', () => st.A && draw());
  ['#showProj', '#showStop', '#showSell'].forEach(s => $(s).addEventListener('change', () => st.A && draw()));
  $('#trendPick').addEventListener('change', e => { st.trendIndex = +e.target.value; runAnalyze(); });
  document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x === b));
    st.view = b.dataset.view; setMode(null); draw();
  }));
  $('#btnSave').addEventListener('click', save);
  $('#btnRegion').addEventListener('click', () => setMode(st.mode === 'region' ? null : 'region'));
  $('#btnPrice').addEventListener('click', () => setMode(st.mode === 'price' ? null : 'price'));

  function status(msg, kind) {
    const el = $('#status');
    if (!msg) { el.hidden = true; return; }
    el.hidden = false;
    el.className = 'status' + (kind === 'err' ? ' err' : '');
    el.innerHTML = (kind === 'busy' ? '<span class="spin"></span>' : '') + '<span>' + msg + '</span>';
  }

  function load(f) {
    if (!f || !f.type.startsWith('image/')) return status('이미지 파일만 올릴 수 있어요.', 'err');
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      st.img = img; st.plotOverride = null; st.manualCal = null; st.cal = null; st.legend = null; st.trendIndex = 0;
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      st.imgData = ctx.getImageData(0, 0, c.width, c.height);
      runExtract(true);
    };
    img.onerror = () => status('이미지를 열 수 없어요.', 'err');
    img.src = url;
  }

  /* ---------- 분석 파이프라인 ---------- */
  async function runExtract(withOcr) {
    const id = ++st.runId;
    status('차트에서 캔들을 읽는 중…', 'busy');
    await new Promise(r => setTimeout(r, 30));
    try {
      st.layout = MoesanExtract.detectLayout(st.imgData);
      const scheme = $('#optScheme').value;
      st.ext = MoesanExtract.extractCandles(st.imgData, { layout: st.layout, plot: st.plotOverride || undefined, scheme: scheme === 'auto' ? undefined : scheme });
    } catch (e) { console.error(e); return status('캔들을 읽지 못했어요. "영역 지정"으로 캔들 영역을 직접 지정해 보세요.', 'err'); }
    runAnalyze();
    if (withOcr && window.Tesseract) {
      status('가격축과 종목명을 읽는 중… (처음 한 번은 몇 초 걸려요)', 'busy');
      try {
        // 같은 OCR 워커를 쓰므로 순서대로 실행
        const cal = await MoesanOCR.readPriceAxis(st.img, st.layout).catch(e => { console.warn(e); return null; });
        const legend = await MoesanOCR.readLegend(st.img, st.layout).catch(e => { console.warn(e); return null; });
        if (id !== st.runId) return;
        st.cal = cal; st.legend = legend;
        if (legend && legend.timeframe && !$('#optTf').value) {
          const sel = $('#optTf'); const opt = [...sel.options].find(o => o.text === legend.timeframe);
          if (opt) sel.value = opt.value || opt.text;
        }
        runAnalyze();
      } catch (e) { console.warn(e); }
    }
    status(null);
  }

  function runAnalyze() {
    const cal = st.manualCal || st.cal;
    const A = MoesanAnalyze.analyze(st.ext.candles, {
      price: cal ? cal.price : undefined, inv: cal ? cal.inv : undefined, trendIndex: st.trendIndex
    });
    $('#result').hidden = false;
    if (!A.ok) { st.A = null; status(A.reason, 'err'); draw(); return; }
    st.A = A;
    const tp = $('#trendPick');
    tp.innerHTML = A.trendCandidates.length
      ? A.trendCandidates.map(c => `<option value="${c.k}">추세선 후보 ${c.k + 1} · 고점 ${c.T}개${c.k === 0 ? ' (추천)' : ''}</option>`).join('')
      : '<option>추세선 없음</option>';
    tp.value = String(A.trendIndex);
    draw(); panel();
  }

  /* ---------- 그리기 ---------- */
  function meta() {
    return {
      ticker: $('#optTicker').value.trim() || (st.legend && st.legend.ticker) || '차트',
      timeframe: $('#optTf').value || (st.legend && st.legend.timeframe) || '',
      show: { proj: $('#showProj').checked, stop: $('#showStop').checked, sell: $('#showSell').checked }
    };
  }

  function draw() {
    const cv = $('#cv');
    if (st.mode && st.img) { drawPicker(); return; }
    if (!st.A) {
      if (st.img) { cv.width = st.img.naturalWidth; cv.height = st.img.naturalHeight; cv.getContext('2d').drawImage(st.img, 0, 0); }
      return;
    }
    if (st.view === 'unified') MoesanRender.renderUnified(cv, st.A, meta());
    else MoesanRender.renderOverlay(cv, st.img, st.A, st.ext, meta());
  }

  function panel() {
    const A = st.A;
    const sim = A.similarity;
    $('#simVal').textContent = sim;
    const fg = $('#ringFg');
    fg.style.strokeDashoffset = String(326.7 * (1 - sim / 100));
    fg.style.stroke = sim >= 80 ? '#22c55e' : sim >= 60 ? '#facc15' : sim >= 40 ? '#fb923c' : '#ef4444';
    $('#grade').textContent = '일치도 ' + A.grade;
    $('#bestTxt').textContent = '가장 가까운 방식: ' + (A.best === 'sanbak' ? '산박 매매법' : '돌산 매매법');
    $('#sbScore').textContent = A.sanbakScore + '점';
    $('#dsScore').textContent = A.dolsanScore + '점';
    $('#sbBar').style.width = A.sanbakScore + '%';
    $('#dsBar').style.width = A.dolsanScore + '%';
    $('#sbStage').textContent = A.sanbak.text;
    $('#dsStage').textContent = A.dolsan.text;
    $('#cardSanbak').classList.toggle('best', A.best === 'sanbak');
    $('#cardDolsan').classList.toggle('best', A.best === 'dolsan');

    const rows = [];
    const P = A.price;
    const c = A.calibrated;
    const v = p => c ? fmt(p) : '보정 필요';
    rows.push(['현재가', v(P(A.bars.C[A.bars.C.length - 1]))]);
    if (A.box) {
      rows.push(['박스 상단 / 하단', c ? `${fmt(P(A.box.top))} / ${fmt(P(A.box.bottom))}` : '보정 필요']);
      rows.push(['산박 매수 (하단 2번째 터치)', v(P(A.box.bottom))]);
      if (A.sanbak.stopPrice) rows.push(['산박 손절 (하단 -1~3%)', c ? `${fmt(A.sanbak.stopPrice.s1)} ~ ${fmt(A.sanbak.stopPrice.s3)}` : '보정 필요']);
    }
    if (A.trend) {
      const lastI = A.bars.I[A.bars.I.length - 1];
      rows.push(['현재 추세선 위치', v(P(A.lineAt(lastI)))]);
    }
    if (A.dolsan.retest) rows.push(['돌산 매수 (리테스트)', v(A.dolsan.retest.price)]);
    if (A.dolsan.stop) rows.push(['돌산 손절 (추세선 재이탈)', v(A.dolsan.stop.price)]);
    A.targets.forEach(t => rows.push([t.label + ' (고점 유동성)', v(t.price)]));
    $('#prices').innerHTML = rows.map(r => `<tr><td class="k">${r[0]}</td><td>${r[1]}</td></tr>`).join('');
    const cal = st.manualCal || st.cal;
    $('#calNote').textContent = c
      ? `가격축 ${st.manualCal ? '직접 보정' : '자동 인식'} 완료${cal && cal.log ? ' (로그 스케일)' : ''}. 값이 다르면 "가격 보정"을 눌러 주세요.`
      : '가격축 숫자를 읽지 못했어요. "가격 보정"을 누르고 가격축 숫자 2곳을 클릭하면 실제 가격이 표시돼요.';

    $('#items').innerHTML = A.items.map(it => `
      <div class="item"><div class="row"><span>${it.name}</span><span>${it.score} / ${it.max}</span></div>
      <div class="bar"><div style="width:${it.score / it.max * 100}%"></div></div><p>${it.note}</p></div>`).join('');
    $('#checks').innerHTML = A.checks.map(k => `<li class="${k.pass ? 'ok' : 'no'}"><b>${k.pass ? '✓' : '!'}</b><div>${k.name}<small>${k.text}</small></div></li>`).join('');
  }

  /* ---------- 영역 지정 / 가격 보정 ---------- */
  function setMode(m) {
    st.mode = m; st.pickPts = []; st.drag = null;
    $('#btnRegion').classList.toggle('on', m === 'region');
    $('#btnPrice').classList.toggle('on', m === 'price');
    $('#canvasWrap').classList.toggle('picking', !!m);
    const hint = $('#modeHint');
    hint.hidden = !m;
    if (m === 'region') hint.textContent = '캔들이 있는 영역을 드래그하세요 (가격축·거래량 제외)';
    if (m === 'price') hint.textContent = '가격축 숫자 1번째를 클릭하세요';
    draw();
  }

  function drawPicker() {
    const cv = $('#cv');
    cv.width = st.img.naturalWidth; cv.height = st.img.naturalHeight;
    const ctx = cv.getContext('2d');
    ctx.drawImage(st.img, 0, 0);
    const s = Math.max(1, cv.width / 1200);
    const p = st.plotOverride || (st.ext && st.ext.plot);
    if (p && st.mode === 'region' && !st.drag) {
      ctx.strokeStyle = 'rgba(250,204,21,.6)'; ctx.setLineDash([8 * s, 6 * s]); ctx.lineWidth = 2 * s;
      ctx.strokeRect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0); ctx.setLineDash([]);
    }
    if (st.drag) {
      const d = st.drag;
      ctx.fillStyle = 'rgba(250,204,21,.12)'; ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2 * s;
      ctx.fillRect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
      ctx.strokeRect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
    }
    st.pickPts.forEach(pt => {
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2 * s;
      ctx.beginPath(); ctx.moveTo(0, pt.y); ctx.lineTo(cv.width, pt.y); ctx.stroke();
    });
  }

  function toImg(e) {
    const cv = $('#cv'), r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height };
  }
  const cv = $('#cv');
  cv.addEventListener('mousedown', e => {
    if (st.mode !== 'region') return;
    const p = toImg(e); st.drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y }; drawPicker();
  });
  cv.addEventListener('mousemove', e => {
    if (st.mode !== 'region' || !st.drag) return;
    const p = toImg(e); st.drag.x1 = p.x; st.drag.y1 = p.y; drawPicker();
  });
  window.addEventListener('mouseup', () => {
    if (st.mode !== 'region' || !st.drag) return;
    const d = st.drag;
    const r = { x0: Math.round(Math.min(d.x0, d.x1)), y0: Math.round(Math.min(d.y0, d.y1)), x1: Math.round(Math.max(d.x0, d.x1)), y1: Math.round(Math.max(d.y0, d.y1)) };
    st.drag = null;
    if (r.x1 - r.x0 < 40 || r.y1 - r.y0 < 40) { drawPicker(); return; }
    st.plotOverride = r; setMode(null); runExtract(false);
  });
  cv.addEventListener('click', e => {
    if (st.mode !== 'price') return;
    const p = toImg(e);
    const v = prompt('이 높이의 가격을 입력하세요 (예: 12.50)');
    const price = v && parseFloat(v.replace(/,/g, ''));
    if (!price || price <= 0) return;
    st.pickPts.push({ y: p.y, p: price });
    if (st.pickPts.length === 1) { $('#modeHint').textContent = '가격축 숫자 2번째(위아래로 떨어진 곳)를 클릭하세요'; drawPicker(); return; }
    const pts = st.pickPts.slice();
    const fit = MoesanOCR.fitScale(pts);
    if (!fit) { alert('두 점의 높이가 너무 가깝거나 가격이 이상해요. 다시 시도해 주세요.'); setMode('price'); return; }
    st.manualCal = fit; setMode(null); runAnalyze();
  });

  /* ---------- 저장 ---------- */
  function save() {
    if (!st.A) return;
    const m = meta();
    const a = document.createElement('a');
    a.download = `뫼산분석_${m.ticker}_${new Date().toISOString().slice(0, 10)}.png`;
    a.href = $('#cv').toDataURL('image/png');
    a.click();
  }
})();
