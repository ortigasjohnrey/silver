let runId = null;
let latestChart = { dates: [], actual: [], predicted: [], absolute_error: [] };
let revealedRows = [];
let chartData = { dates: [], actual: [], predicted: [], minY: 0, maxY: 0, plotW: 0, plotH: 0, pad: {} };

const $ = (id) => document.getElementById(id);

function money(x) {
  if (x === null || x === undefined || Number.isNaN(Number(x))) return '—';
  return Number(x).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function fixed(x, d = 4) {
  if (x === null || x === undefined || Number.isNaN(Number(x))) return '—';
  return Number(x).toFixed(d);
}
function setAlert(id, msg, kind = 'neutral') {
  const el = $(id);
  el.className = `alert ${kind}`;
  el.textContent = msg;
}
function setButtons({ started = false, finished = false } = {}) {
  $('nextBtn').disabled = !started || finished;
  $('resetBtn').disabled = !started;
  $('downloadBtn').disabled = revealedRows.length === 0;
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, options);
  let data;
  try { data = await res.json(); } catch { data = { ok: false, error: await res.text() }; }
  if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed: ${res.status}`);
  return data;
}

async function checkStatus() {
  try {
    const data = await apiJson(`/api/status`);
  } catch (err) {
    // Silent fail
  }
}

async function startSimulation() {
  $('startBtn').disabled = true;
  setAlert('message', 'Loading trained model, scalers, and simulation rows...', 'neutral');
  try {
    const payload = {
      start_date: $('startDate').value
    };
    const data = await apiJson('/api/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    runId = data.run_id;
    latestChart = data.chart;
    revealedRows = [];
    $('logBody').innerHTML = '';
    updateMetrics(null, data.metrics, data.remaining_rows);
    drawChart(latestChart);
    setButtons({ started: true, finished: false });
    let msg = `Loaded ${data.total_rows} forecast rows. First anchor date: ${data.first_anchor_date}; first forecast date: ${data.first_forecast_date}.`;
    if (data.start_note) msg += ` Note: ${data.start_note}`;
    setAlert('message', msg, data.start_note ? 'warn' : 'good');
  } catch (err) {
    runId = null;
    setButtons({ started: false });
    setAlert('message', err.message, 'bad');
  } finally {
    $('startBtn').disabled = false;
  }
}

async function nextDayPredict() {
  if (!runId) return;
  $('nextBtn').disabled = true;
  try {
    const data = await apiJson('/api/next', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_id: runId })
    });
    if (data.current_row) {
      revealedRows.push(data.current_row);
      prependLog(data.current_row);
      updateMetrics(data.current_row, data.metrics, data.remaining_rows);
      latestChart = data.chart;
      drawChart(latestChart);
      setAlert('message', data.finished ? 'Simulation finished. You reached the final available forecast row.' : 'Next forecast revealed and metrics updated.', data.finished ? 'neutral' : 'good');
    } else {
      setAlert('message', data.message || 'Simulation finished.', 'neutral');
    }
    setButtons({ started: true, finished: data.finished });
  } catch (err) {
    setAlert('message', err.message, 'bad');
    setButtons({ started: true, finished: false });
  }
}

async function resetRun() {
  if (!runId) return;
  try {
    const data = await apiJson('/api/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_id: runId })
    });
    latestChart = data.chart;
    revealedRows = [];
    $('logBody').innerHTML = '';
    updateMetrics(null, data.metrics, data.remaining_rows);
    drawChart(latestChart);
    setButtons({ started: true, finished: false });
    setAlert('message', 'Current run reset. Click Next Day Predict again.', 'neutral');
  } catch (err) {
    setAlert('message', err.message, 'bad');
  }
}

function updateMetrics(row, metrics = {}, remaining = null) {
  $('mAnchor').textContent = row ? row.anchor_date : '—';
  $('mDate').textContent = row ? row.forecast_date : '—';
  $('mPred').textContent = row ? money(row.predicted_price) : '—';
  $('mActual').textContent = row ? money(row.actual_price) : '—';
  $('mErr').textContent = row ? money(row.absolute_error) : '—';
  $('mRmse').textContent = metrics && metrics.rmse !== null ? money(metrics.rmse) : '—';
  $('mR2').textContent = metrics && metrics.r2 !== null ? fixed(metrics.r2, 4) : (metrics && metrics.rows === 1 ? 'N/A' : '—');
}

function prependLog(row) {
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td>${row.anchor_date}</td>
    <td>${row.forecast_date}</td>
    <td>${money(row.predicted_price)}</td>
    <td>${money(row.actual_price)}</td>
    <td>${money(row.absolute_error)}</td>
  `;
  $('logBody').prepend(tr);
}

function downloadCsv() {
  if (revealedRows.length === 0) return;
  const cols = ['anchor_date','forecast_date','predicted_price','actual_price','absolute_error','predicted_return','actual_return','squared_error'];
  const escape = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const csv = [cols.join(',')].concat(revealedRows.map(row => cols.map(c => escape(row[c])).join(','))).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'revealed_gold_simulation_log.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function drawChart(chart) {
  const canvas = $('chart');
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const pad = { left: 76, right: 34, top: 34, bottom: 68 };

  ctx.clearRect(0, 0, w, h);
  // Dark background with gradient effect
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, '#0a0f1a');
  gradient.addColorStop(1, '#111627');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  const dates = chart.dates || [];
  const actual = (chart.actual || []).map(Number);
  const predicted = (chart.predicted || []).map(Number);

  ctx.fillStyle = '#e3e8f0';
  ctx.font = 'bold 16px Arial';
  ctx.fillText('Actual vs Predicted Silver Price Movement', pad.left, 23);

  ctx.strokeStyle = '#2a3142';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad.left, pad.top);
  ctx.lineTo(pad.left, h - pad.bottom);
  ctx.lineTo(w - pad.right, h - pad.bottom);
  ctx.stroke();

  if (!dates.length) {
    ctx.fillStyle = '#a0aec0';
    ctx.font = '15px Arial';
    ctx.fillText('No forecast revealed yet. Click Next Day Predict.', pad.left + 18, h / 2);
    chartData = { dates: [], actual: [], predicted: [], minY: 0, maxY: 0, plotW: 0, plotH: 0, pad: {} };
    return;
  }

  const allVals = actual.concat(predicted).filter(v => Number.isFinite(v));
  let minY = Math.min(...allVals);
  let maxY = Math.max(...allVals);
  const span = maxY - minY || 1;
  minY -= span * 0.08;
  maxY += span * 0.08;

  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const x = (i) => dates.length === 1 ? pad.left + plotW / 2 : pad.left + i * plotW / (dates.length - 1);
  const y = (v) => h - pad.bottom - ((v - minY) / (maxY - minY)) * plotH;

  // Store chart data for hover interaction
  chartData = { dates, actual, predicted, minY, maxY, plotW, plotH, pad, w, h, x, y };

  // Grid and y-axis labels.
  ctx.font = '12px Arial';
  for (let i = 0; i <= 4; i++) {
    const value = minY + i * (maxY - minY) / 4;
    const yy = y(value);
    ctx.strokeStyle = '#1a1f2e';
    ctx.beginPath();
    ctx.moveTo(pad.left, yy);
    ctx.lineTo(w - pad.right, yy);
    ctx.stroke();
    ctx.fillStyle = '#a0aec0';
    ctx.fillText(value.toFixed(2), 10, yy + 4);
  }

  function drawLine(values, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    values.forEach((v, i) => {
      const xx = x(i), yy = y(v);
      if (i === 0) ctx.moveTo(xx, yy);
      else ctx.lineTo(xx, yy);
    });
    ctx.stroke();
    values.forEach((v, i) => {
      ctx.beginPath();
      ctx.arc(x(i), y(v), 4, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    });
  }

  drawLine(actual, '#9ca3af');
  drawLine(predicted, '#ef4444');

  // Legend.
  ctx.font = 'bold 13px Arial';
  ctx.fillStyle = '#9ca3af';
  ctx.fillText('Actual', w - 178, 24);
  ctx.fillStyle = '#ef4444';
  ctx.fillText('Predicted', w - 112, 24);

  // Date labels.
  ctx.fillStyle = '#a0aec0';
  ctx.font = '12px Arial';
  ctx.fillText(dates[0], pad.left, h - 30);
  ctx.textAlign = 'right';
  ctx.fillText(dates[dates.length - 1], w - pad.right, h - 30);
  ctx.textAlign = 'left';

  // Latest marker label.
  const lastIdx = dates.length - 1;
  ctx.fillStyle = '#60a5fa';
  ctx.font = 'bold 12px Arial';
  ctx.fillText(`Latest: ${dates[lastIdx]}`, Math.max(pad.left, x(lastIdx) - 130), Math.max(48, y(predicted[lastIdx]) - 16));
}

function drawTooltip(canvas, ctx, hoverIdx) {
  if (hoverIdx === null || !chartData.dates.length) return;
  
  const pad = chartData.pad;
  const date = chartData.dates[hoverIdx];
  const actualVal = chartData.actual[hoverIdx];
  const predictedVal = chartData.predicted[hoverIdx];
  const error = Math.abs(actualVal - predictedVal);
  
  // Tooltip content
  const lines = [
    `Date: ${date}`,
    `Actual: $${actualVal.toFixed(2)}`,
    `Predicted: $${predictedVal.toFixed(2)}`,
    `Error: $${error.toFixed(2)}`
  ];
  
  // Tooltip dimensions
  const lineHeight = 18;
  const padding = 12;
  const width = 180;
  const height = lines.length * lineHeight + padding * 2;
  
  // Tooltip position (follow cursor but stay within bounds)
  const xx = chartData.x(hoverIdx);
  let tooltipX = xx + 20;
  let tooltipY = chartData.y(predictedVal) - 60;
  
  // Keep tooltip within canvas
  if (tooltipX + width > chartData.w - 10) {
    tooltipX = chartData.w - width - 10;
  }
  if (tooltipY < 10) {
    tooltipY = 10;
  }
  
  // Draw tooltip background
  ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
  ctx.strokeStyle = 'rgba(59, 130, 246, 0.4)';
  ctx.lineWidth = 1;
  ctx.fillRect(tooltipX, tooltipY, width, height);
  ctx.strokeRect(tooltipX, tooltipY, width, height);
  
  // Draw tooltip text
  ctx.fillStyle = '#e3e8f0';
  ctx.font = '13px Arial';
  lines.forEach((line, i) => {
    ctx.fillText(line, tooltipX + padding, tooltipY + padding + (i + 1) * lineHeight - 4);
  });
  
  // Draw connecting line to data point
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.3)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(xx, chartData.y(predictedVal));
  ctx.lineTo(tooltipX + width / 2, tooltipY + height);
  ctx.stroke();
  ctx.setLineDash([]);
}

window.addEventListener('load', () => {
  checkStatus();
  drawChart(latestChart);
  setAlert('message', 'Select a starting date and click Load Simulation to begin.', 'neutral');
  $('startBtn').addEventListener('click', startSimulation);
  $('nextBtn').addEventListener('click', nextDayPredict);
  $('resetBtn').addEventListener('click', resetRun);
  $('downloadBtn').addEventListener('click', downloadCsv);
  
  // Add hover tooltip functionality
  const canvas = $('chart');
  canvas.addEventListener('mousemove', (e) => {
    if (!chartData.dates || !chartData.dates.length) return;
    
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    
    // Find nearest data point
    let nearestIdx = null;
    let nearestDist = Infinity;
    
    for (let i = 0; i < chartData.dates.length; i++) {
      const xx = chartData.x(i);
      const yy = chartData.y(chartData.predicted[i]);
      const dist = Math.hypot(mouseX - xx, mouseY - yy);
      
      if (dist < 25 && dist < nearestDist) {
        nearestDist = dist;
        nearestIdx = i;
      }
    }
    
    // Redraw with tooltip
    drawChart(latestChart);
    if (nearestIdx !== null) {
      const ctx = canvas.getContext('2d');
      drawTooltip(canvas, ctx, nearestIdx);
    }
  });
  
  canvas.addEventListener('mouseleave', () => {
    drawChart(latestChart);
  });
});
