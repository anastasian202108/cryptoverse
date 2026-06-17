/* ============================================================
   CRYPTOVERSE — Main App Logic
   ============================================================ */

'use strict';

// ─── CONFIG ───────────────────────────────────────────────────
const COINGECKO  = 'https://api.coingecko.com/api/v3';
const FNG_API    = 'https://api.alternative.me/fng/?limit=1';
const REFRESH_MS = 60000; // auto-refresh every 60s
const CACHE      = {};
const CACHE_TTL  = 45000; // 45s

// ─── STATE ────────────────────────────────────────────────────
const state = {
  topCoins:    [],
  allMarkets:  [],
  portfolio:   JSON.parse(localStorage.getItem('cv_portfolio') || '[]'),
  openaiKey:   localStorage.getItem('cv_openai_key') || '',
  chatHistory: [],
  priceChart:  null,
  pieChart:    null,
  currentCoin: 'bitcoin',
  currentDays: 7,
  demoMode:    false,
};

// ─── NAVIGATION ──────────────────────────────────────────────
const pages  = document.querySelectorAll('.page');
const navBtns = document.querySelectorAll('.nav-btn');

function showPage(name) {
  pages.forEach(p => p.classList.toggle('active', p.id === `page-${name}`));
  navBtns.forEach(b => b.classList.toggle('active', b.dataset.page === name));
  document.getElementById('mobileMenu').classList.remove('open');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.querySelectorAll('[data-page]').forEach(el => {
  el.addEventListener('click', () => showPage(el.dataset.page));
});

document.getElementById('hamburger').addEventListener('click', () => {
  document.getElementById('mobileMenu').classList.toggle('open');
});

// ─── TOAST ──────────────────────────────────────────────────
function toast(msg, ms = 2500) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), ms);
}

// ─── HELPERS ─────────────────────────────────────────────────
function fmt(n, digits = 2) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  if (Math.abs(n) >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
  if (Math.abs(n) >= 1e9)  return '$' + (n / 1e9).toFixed(2) + 'B';
  if (Math.abs(n) >= 1e6)  return '$' + (n / 1e6).toFixed(2) + 'M';
  if (Math.abs(n) >= 1)    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return '$' + n.toPrecision(4);
}

function fmtPct(n) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  const sign = n >= 0 ? '+' : '';
  return sign + n.toFixed(2) + '%';
}

function pctClass(n) { return n >= 0 ? 'up' : 'down'; }

function imgEl(src, alt, cls = '') {
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt;
  img.className = cls;
  img.onerror = function() {
    const fb = document.createElement('div');
    fb.className = 'coin-logo-fallback';
    fb.textContent = alt.slice(0,3).toUpperCase();
    this.replaceWith(fb);
  };
  return img;
}

async function fetchWithCache(url, ttl = CACHE_TTL) {
  const now = Date.now();
  if (CACHE[url] && now - CACHE[url].ts < ttl) return CACHE[url].data;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  CACHE[url] = { data, ts: now };
  return data;
}

// ─── TICKER ──────────────────────────────────────────────────
function buildTicker(coins) {
  if (!coins.length) return;
  const items = coins.slice(0, 20).map(c => {
    const up = c.price_change_percentage_24h >= 0;
    return `<span class="ticker-item">
      <span class="ticker-coin">${c.symbol.toUpperCase()}</span>
      <span class="ticker-price">${fmt(c.current_price)}</span>
      <span class="${up ? 'ticker-up' : 'ticker-down'}">${fmtPct(c.price_change_percentage_24h)}</span>
    </span>`;
  }).join('');
  const doubled = items + items; // duplicate for seamless loop
  document.getElementById('tickerTrack').innerHTML = doubled;
}

// ─── GLOBAL STATS ────────────────────────────────────────────
async function loadGlobalStats() {
  try {
    const [global, fng] = await Promise.all([
      fetchWithCache(`${COINGECKO}/global`),
      fetchWithCache(FNG_API, 300000),
    ]);
    const d = global.data;
    const mcap = d.total_market_cap.usd;
    const mcapChange = d.market_cap_change_percentage_24h_usd;
    const vol = d.total_volume.usd;
    const btcDom = d.market_cap_percentage.btc;

    document.getElementById('globalMarketCap').textContent = fmt(mcap);
    const mcEl = document.getElementById('globalMcChange');
    mcEl.textContent = fmtPct(mcapChange);
    mcEl.className = 'stat-change ' + pctClass(mcapChange);

    document.getElementById('globalVolume').textContent = fmt(vol);

    document.getElementById('btcDominance').textContent = btcDom.toFixed(1) + '%';
    document.getElementById('dominanceBar').style.width = btcDom.toFixed(1) + '%';

    // Fear & Greed
    const fngVal = parseInt(fng.data[0].value);
    const fngName = fng.data[0].value_classification;
    document.getElementById('fngValue').textContent = fngVal;
    document.getElementById('fngLabel').textContent = fngName;
    document.getElementById('fngBar').style.left = fngVal + '%';
    const fngEl = document.getElementById('fngValue');
    if (fngVal <= 25)      fngEl.style.color = '#ef4444';
    else if (fngVal <= 45) fngEl.style.color = '#f59e0b';
    else if (fngVal <= 55) fngEl.style.color = '#eab308';
    else if (fngVal <= 75) fngEl.style.color = '#22c55e';
    else                   fngEl.style.color = '#10b981';
  } catch(e) {
    console.warn('Global stats error:', e.message);
  }
}

// ─── TOP COINS ───────────────────────────────────────────────
async function loadTopCoins() {
  try {
    const coins = await fetchWithCache(
      `${COINGECKO}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&sparkline=true&price_change_percentage=24h,7d`
    );
    state.topCoins   = coins;
    state.allMarkets = coins;

    buildTicker(coins);
    renderTopCoinsGrid(coins.slice(0, 12));
    renderMovers(coins);
    renderMarketTable(coins);
  } catch(e) {
    console.warn('Top coins error:', e.message);
    document.getElementById('topCoinsGrid').innerHTML = '<div class="loading-state">⚠ Rate limited. Please wait 60s and refresh.</div>';
  }
}

function renderTopCoinsGrid(coins) {
  const grid = document.getElementById('topCoinsGrid');
  grid.innerHTML = coins.map(c => {
    const up = c.price_change_percentage_24h >= 0;
    return `<div class="coin-card" onclick="openCoinChart('${c.id}')">
      <div class="coin-card-top">
        <img src="${c.image}" alt="${c.symbol}" class="coin-logo" onerror="this.outerHTML='<div class=\'coin-logo-fallback\'>${c.symbol.slice(0,3).toUpperCase()}</div>'">
        <div class="coin-name-wrap">
          <div class="coin-sym">${c.symbol}</div>
          <div class="coin-name-sm">${c.name}</div>
        </div>
      </div>
      <div class="coin-price-val">${fmt(c.current_price)}</div>
      <span class="coin-change ${up ? 'up' : 'down'}">${fmtPct(c.price_change_percentage_24h)}</span>
    </div>`;
  }).join('');
}

function renderMovers(coins) {
  const sorted = [...coins].sort((a,b) => b.price_change_percentage_24h - a.price_change_percentage_24h);
  const gainers = sorted.slice(0, 5);
  const losers  = sorted.slice(-5).reverse();

  function moverRow(c, isGainer) {
    const pct = c.price_change_percentage_24h;
    return `<div class="mover-row" onclick="openCoinChart('${c.id}')">
      <img src="${c.image}" alt="${c.symbol}" class="mover-logo" onerror="this.style.display='none'">
      <div class="mover-info">
        <div class="mover-sym">${c.symbol.toUpperCase()}</div>
        <div class="mover-price">${fmt(c.current_price)}</div>
      </div>
      <span class="coin-change ${isGainer ? 'up' : 'down'}">${fmtPct(pct)}</span>
    </div>`;
  }

  document.getElementById('gainersListEl').innerHTML = gainers.map(c => moverRow(c, true)).join('');
  document.getElementById('losersListEl').innerHTML  = losers.map(c => moverRow(c, false)).join('');
}

// ─── MARKET TABLE ────────────────────────────────────────────
function renderMarketTable(coins) {
  const tbody = document.getElementById('marketTableBody');
  tbody.innerHTML = coins.map((c, i) => {
    const up24 = c.price_change_percentage_24h >= 0;
    const up7  = (c.price_change_percentage_7d_in_currency || 0) >= 0;
    const sparkId = `spark-${c.id}`;
    return `<tr onclick="openCoinChart('${c.id}')">
      <td class="td-rank">${i + 1}</td>
      <td><div class="td-coin">
        <img src="${c.image}" alt="${c.symbol}" class="td-coin-logo" onerror="this.style.display='none'">
        <div><div class="td-coin-name">${c.name}</div><div class="td-coin-sym">${c.symbol}</div></div>
      </div></td>
      <td class="td-price">${fmt(c.current_price)}</td>
      <td><span class="coin-change ${up24 ? 'up' : 'down'}">${fmtPct(c.price_change_percentage_24h)}</span></td>
      <td><span class="coin-change ${up7 ? 'up' : 'down'}">${fmtPct(c.price_change_percentage_7d_in_currency)}</span></td>
      <td class="td-mcap">${fmt(c.market_cap)}</td>
      <td class="td-vol">${fmt(c.total_volume)}</td>
      <td class="sparkline-cell"><canvas id="${sparkId}" width="80" height="30"></canvas></td>
    </tr>`;
  }).join('');

  // Draw sparklines
  coins.forEach(c => {
    const canvas = document.getElementById(`spark-${c.id}`);
    if (!canvas || !c.sparkline_in_7d?.price?.length) return;
    drawSparkline(canvas, c.sparkline_in_7d.price, c.price_change_percentage_7d_in_currency >= 0);
  });
}

function drawSparkline(canvas, prices, isUp) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const min = Math.min(...prices), max = Math.max(...prices);
  const range = max - min || 1;
  const color = isUp ? '#10b981' : '#ef4444';

  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  prices.forEach((p, i) => {
    const x = (i / (prices.length - 1)) * w;
    const y = h - ((p - min) / range) * h;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Fill
  ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
  ctx.fillStyle = isUp ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.1)';
  ctx.fill();
}

// Market search & sort
document.getElementById('marketSearch').addEventListener('input', e => {
  const q = e.target.value.toLowerCase();
  const filtered = state.allMarkets.filter(c =>
    c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q)
  );
  renderMarketTable(filtered);
});

document.querySelectorAll('.mf-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mf-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const key = btn.dataset.sort;
    const sorted = [...state.allMarkets].sort((a,b) => (b[key] || 0) - (a[key] || 0));
    renderMarketTable(sorted);
  });
});

// ─── CHART PAGE ──────────────────────────────────────────────
function openCoinChart(coinId) {
  state.currentCoin = coinId;
  document.getElementById('coinSelect').value = coinId;
  showPage('chart');
  loadPriceChart(coinId, state.currentDays);
}

async function loadPriceChart(coinId, days) {
  document.getElementById('chartLoading').style.display = 'flex';
  try {
    const [chartData, coinInfo] = await Promise.all([
      fetchWithCache(`${COINGECKO}/coins/${coinId}/market_chart?vs_currency=usd&days=${days}`),
      fetchWithCache(`${COINGECKO}/coins/${coinId}?localization=false&tickers=false&community_data=false&developer_data=false`),
    ]);

    // Update coin info bar
    const coin = coinInfo.market_data;
    const price = coin.current_price.usd;
    const change = coin.price_change_percentage_24h;
    document.getElementById('cciName').textContent = coinInfo.name;
    document.getElementById('cciPrice').textContent = fmt(price);
    const cciChange = document.getElementById('cciChange');
    cciChange.textContent = fmtPct(change);
    cciChange.className = 'cci-change ' + pctClass(change);
    const logoWrap = document.getElementById('cciLogo');
    logoWrap.innerHTML = `<img src="${coinInfo.image.large}" style="width:40px;height:40px;border-radius:50%;object-fit:cover">`;

    // Chart stats
    document.getElementById('chartStats').innerHTML = [
      { label: 'Market Cap',    value: fmt(coin.market_cap.usd) },
      { label: '24h Volume',    value: fmt(coin.total_volume.usd) },
      { label: '24h High',      value: fmt(coin.high_24h.usd) },
      { label: '24h Low',       value: fmt(coin.low_24h.usd) },
      { label: 'All Time High', value: fmt(coin.ath.usd) },
      { label: 'Circulating',   value: coin.circulating_supply ? coin.circulating_supply.toLocaleString() : '—' },
    ].map(s => `<div class="cs-card"><div class="cs-label">${s.label}</div><div class="cs-value">${s.value}</div></div>`).join('');

    // Draw chart
    const prices = chartData.prices;
    const labels = prices.map(p => {
      const d = new Date(p[0]);
      return days <= 1 ? d.toLocaleTimeString('en',{hour:'2-digit',minute:'2-digit'})
           : days <= 30 ? d.toLocaleDateString('en',{month:'short',day:'numeric'})
           : d.toLocaleDateString('en',{month:'short',day:'numeric'});
    });
    const vals = prices.map(p => p[1]);
    const isUp = vals[vals.length-1] >= vals[0];
    const color = isUp ? '#10b981' : '#ef4444';

    if (state.priceChart) state.priceChart.destroy();
    const canvas = document.getElementById('priceChart');
    const ctx = canvas.getContext('2d');

    const gradient = ctx.createLinearGradient(0, 0, 0, 400);
    gradient.addColorStop(0, isUp ? 'rgba(16,185,129,0.25)' : 'rgba(239,68,68,0.25)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');

    state.priceChart = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          data: vals,
          borderColor: color,
          borderWidth: 2,
          backgroundColor: gradient,
          fill: true,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.3,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        interaction: { intersect: false, mode: 'index' },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0f1a2e',
            borderColor: 'rgba(59,130,246,0.3)',
            borderWidth: 1,
            titleColor: '#7ba4f8',
            bodyColor: '#e2eaf8',
            callbacks: {
              label: ctx => fmt(ctx.raw),
            },
          },
        },
        scales: {
          x: {
            ticks: {
              color: 'rgba(226,234,248,0.4)',
              font: { size: 10, family: 'Inter' },
              maxTicksLimit: days <= 1 ? 8 : 7,
            },
            grid: { color: 'rgba(255,255,255,0.04)' },
          },
          y: {
            position: 'right',
            ticks: {
              color: 'rgba(226,234,248,0.4)',
              font: { size: 10, family: 'Space Mono' },
              callback: v => fmt(v, 0),
            },
            grid: { color: 'rgba(255,255,255,0.04)' },
          },
        },
      },
    });

    document.getElementById('chartLoading').style.display = 'none';
  } catch(e) {
    document.getElementById('chartLoading').textContent = '⚠ Could not load chart data. Please try again.';
    console.warn('Chart error:', e.message);
  }
}

// Time range buttons
document.querySelectorAll('.tr-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tr-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.currentDays = parseInt(btn.dataset.days);
    loadPriceChart(state.currentCoin, state.currentDays);
  });
});

// Coin selector
document.getElementById('coinSelect').addEventListener('change', e => {
  state.currentCoin = e.target.value;
  loadPriceChart(state.currentCoin, state.currentDays);
});

// ─── PORTFOLIO ───────────────────────────────────────────────
function savePortfolio() {
  localStorage.setItem('cv_portfolio', JSON.stringify(state.portfolio));
}

async function renderPortfolio() {
  const list = document.getElementById('portfolioList');
  if (!state.portfolio.length) {
    list.innerHTML = '<div class="empty-state">No holdings yet. Add your first coin above!</div>';
    document.getElementById('portfolioTotal').textContent = '$0.00';
    document.getElementById('portfolioPnl').textContent = '';
    if (state.pieChart) { state.pieChart.destroy(); state.pieChart = null; }
    return;
  }

  // Fetch current prices
  const ids = [...new Set(state.portfolio.map(h => h.id))].join(',');
  let prices = {};
  try {
    const data = await fetchWithCache(`${COINGECKO}/simple/price?ids=${ids}&vs_currencies=usd`);
    prices = data;
  } catch(e) { console.warn('Portfolio price fetch error'); }

  let totalCurrent = 0, totalCost = 0;
  const rows = state.portfolio.map((h, idx) => {
    const cp = prices[h.id]?.usd || h.buyPrice;
    const curVal = cp * h.amount;
    const costVal = h.buyPrice * h.amount;
    const pnl = curVal - costVal;
    const pnlPct = costVal ? (pnl / costVal) * 100 : 0;
    totalCurrent += curVal;
    totalCost += costVal;
    return { h, cp, curVal, pnl, pnlPct, idx };
  });

  const totalPnl = totalCurrent - totalCost;
  const totalPnlPct = totalCost ? (totalPnl / totalCost) * 100 : 0;
  document.getElementById('portfolioTotal').textContent = fmt(totalCurrent);
  const pnlEl = document.getElementById('portfolioPnl');
  pnlEl.textContent = `${fmtPct(totalPnlPct)}  (${totalPnl >= 0 ? '+' : ''}${fmt(totalPnl)})`;
  pnlEl.className = 'pt-pnl ' + pctClass(totalPnl);

  // Get coin logos
  const coinMeta = {};
  if (state.allMarkets.length) {
    state.allMarkets.forEach(c => { coinMeta[c.id] = c; });
  }

  list.innerHTML = rows.map(({ h, cp, curVal, pnl, pnlPct, idx }) => {
    const meta = coinMeta[h.id] || {};
    const logo = meta.image || '';
    return `<div class="holding-row">
      ${logo ? `<img src="${logo}" alt="${h.id}" class="holding-logo" onerror="this.style.display='none'">` : ''}
      <div class="holding-info">
        <div class="holding-name">${h.name} <span style="color:var(--text-dim);font-size:0.75rem">${h.symbol.toUpperCase()}</span></div>
        <div class="holding-amount">${h.amount} @ ${fmt(h.buyPrice)}</div>
      </div>
      <div class="holding-values">
        <div class="holding-cur-val">${fmt(curVal)}</div>
        <div class="holding-pnl ${pctClass(pnl)}">${fmtPct(pnlPct)} (${pnl >= 0 ? '+' : ''}${fmt(pnl)})</div>
      </div>
      <button class="holding-del" onclick="deleteHolding(${idx})" title="Remove">✕</button>
    </div>`;
  }).join('');

  // Pie chart
  const PIE_COLORS = ['#3b82f6','#10b981','#f59e0b','#8b5cf6','#ef4444','#06b6d4','#f472b6','#a3e635','#fb923c','#e879f9'];
  const pieData = rows.map(r => r.curVal);
  const pieLabels = rows.map(r => r.h.symbol.toUpperCase());

  if (state.pieChart) state.pieChart.destroy();
  const pieCtx = document.getElementById('portfolioPieChart').getContext('2d');
  state.pieChart = new Chart(pieCtx, {
    type: 'doughnut',
    data: {
      labels: pieLabels,
      datasets: [{
        data: pieData,
        backgroundColor: PIE_COLORS.slice(0, pieData.length),
        borderColor: '#060b14',
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => `${ctx.label}: ${fmt(ctx.raw)} (${((ctx.raw / totalCurrent) * 100).toFixed(1)}%)`,
          },
        },
      },
      cutout: '65%',
    },
  });

  // Legend
  document.getElementById('portfolioLegend').innerHTML = pieLabels.map((l, i) =>
    `<div class="legend-item">
       <div class="legend-dot" style="background:${PIE_COLORS[i]}"></div>
       ${l} — ${((pieData[i] / totalCurrent) * 100).toFixed(1)}%
     </div>`
  ).join('');
}

window.deleteHolding = function(idx) {
  state.portfolio.splice(idx, 1);
  savePortfolio();
  renderPortfolio();
};

document.getElementById('addHoldingBtn').addEventListener('click', async () => {
  const select = document.getElementById('addCoinSelect');
  const amount = parseFloat(document.getElementById('addAmount').value);
  const buyPrice = parseFloat(document.getElementById('addBuyPrice').value);
  if (!amount || !buyPrice || amount <= 0 || buyPrice <= 0) {
    toast('⚠ Please fill in amount and buy price');
    return;
  }
  const coinId = select.value;
  const coinName = select.options[select.selectedIndex].text;
  const symbol = coinName.match(/\(([^)]+)\)/)?.[1] || coinId.slice(0,4).toUpperCase();
  const name = coinName.replace(/\s*\([^)]+\)/, '');
  state.portfolio.push({ id: coinId, name, symbol, amount, buyPrice });
  savePortfolio();
  document.getElementById('addAmount').value = '';
  document.getElementById('addBuyPrice').value = '';
  toast('✓ Added to portfolio!');
  await renderPortfolio();
});

// ─── AI INSIGHTS ─────────────────────────────────────────────
document.getElementById('saveKeyBtn').addEventListener('click', () => {
  const key = document.getElementById('aiKeyInput').value.trim();
  if (!key.startsWith('sk-')) { toast('⚠ Invalid API key format'); return; }
  state.openaiKey = key;
  localStorage.setItem('cv_openai_key', key);
  showAIChat();
});

document.getElementById('skipKeyBtn').addEventListener('click', () => {
  state.demoMode = true;
  state.openaiKey = '';
  showAIChat();
});

document.getElementById('changeKeyBtn').addEventListener('click', () => {
  document.getElementById('aiKeyWrap').style.display = 'flex';
  document.getElementById('aiChatWrap').style.display = 'none';
});

function showAIChat() {
  document.getElementById('aiKeyWrap').style.display = 'none';
  document.getElementById('aiChatWrap').style.display = 'flex';
}

// Show chat if key already saved
if (state.openaiKey) showAIChat();

// Suggestions
document.querySelectorAll('.suggestion-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.getElementById('chatInput').value = btn.dataset.q;
    sendChatMessage();
  });
});

document.getElementById('sendBtn').addEventListener('click', sendChatMessage);
document.getElementById('chatInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') sendChatMessage();
});

function buildMarketContext() {
  const coins = state.topCoins.slice(0, 10);
  if (!coins.length) return '';
  const topList = coins.map(c =>
    `${c.name} (${c.symbol.toUpperCase()}): $${c.current_price.toLocaleString()} (${fmtPct(c.price_change_percentage_24h)} 24h)`
  ).join('\n');
  const fngText = document.getElementById('fngValue').textContent;
  const fngLabel = document.getElementById('fngLabel').textContent;
  const mcap = document.getElementById('globalMarketCap').textContent;
  return `\n\n[LIVE MARKET DATA - ${new Date().toUTCString()}]\nTotal Market Cap: ${mcap}\nFear & Greed Index: ${fngText} (${fngLabel})\nTop Coins:\n${topList}`;
}

async function sendChatMessage() {
  const input = document.getElementById('chatInput');
  const q = input.value.trim();
  if (!q) return;
  input.value = '';

  addChatMsg('user', q);
  const typingId = addTypingIndicator();
  document.getElementById('sendBtn').disabled = true;

  if (state.demoMode || !state.openaiKey) {
    await new Promise(r => setTimeout(r, 1200));
    removeTypingIndicator(typingId);
    addChatMsg('assistant', getDemoResponse(q));
    document.getElementById('sendBtn').disabled = false;
    return;
  }

  const context = buildMarketContext();
  const systemMsg = `You are CryptoVerse AI, an expert cryptocurrency market analyst. You explain things clearly for all levels of experience. You have access to live market data. Always be helpful, accurate, and concise. When giving opinions about investment, always remind users that crypto is volatile and this is not financial advice.${context}`;

  state.chatHistory.push({ role: 'user', content: q });

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${state.openaiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: systemMsg },
          ...state.chatHistory.slice(-10),
        ],
        temperature: 0.7,
        max_tokens: 600,
      }),
    });

    const data = await res.json();
    if (data.error) throw new Error(data.error.message);
    const reply = data.choices[0].message.content;
    state.chatHistory.push({ role: 'assistant', content: reply });
    removeTypingIndicator(typingId);
    addChatMsg('assistant', reply);
  } catch(e) {
    removeTypingIndicator(typingId);
    addChatMsg('assistant', `⚠ Error: ${e.message}. Please check your API key.`);
  }

  document.getElementById('sendBtn').disabled = false;
}

function addChatMsg(role, text) {
  const msgs = document.getElementById('chatMessages');
  const div = document.createElement('div');
  div.className = `chat-msg ${role}`;
  div.innerHTML = `
    <div class="msg-avatar">${role === 'assistant' ? '◈' : '✦'}</div>
    <div class="msg-bubble">${text.replace(/\n/g, '<br>')}</div>
  `;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
}

function addTypingIndicator() {
  const msgs = document.getElementById('chatMessages');
  const id = 'typing-' + Date.now();
  const div = document.createElement('div');
  div.className = 'chat-msg assistant';
  div.id = id;
  div.innerHTML = `
    <div class="msg-avatar">◈</div>
    <div class="msg-bubble typing">
      <div class="typing-dot"></div>
      <div class="typing-dot"></div>
      <div class="typing-dot"></div>
    </div>
  `;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
  return id;
}

function removeTypingIndicator(id) {
  document.getElementById(id)?.remove();
}

function getDemoResponse(q) {
  const ql = q.toLowerCase();
  if (ql.includes('bitcoin') || ql.includes('btc')) return "Bitcoin (BTC) is the world's first and largest cryptocurrency, created in 2009 by the pseudonymous Satoshi Nakamoto. It operates on a decentralised blockchain, meaning no single government or company controls it. Bitcoin has a fixed supply of 21 million coins, which is one reason many consider it 'digital gold'. Its price is highly volatile — it has gone from near zero to over $60,000 and back down multiple times.\n\n⚠ This is not financial advice. Crypto is high risk.";
  if (ql.includes('ethereum') || ql.includes('eth')) return "Ethereum (ETH) is the second largest cryptocurrency. Unlike Bitcoin, Ethereum is a programmable blockchain — it lets developers build 'smart contracts' and decentralised apps (dApps). Most NFTs, DeFi platforms, and many tokens are built on Ethereum. It switched to 'Proof of Stake' in 2022 (The Merge), making it far more energy efficient.\n\n⚠ This is not financial advice.";
  if (ql.includes('fear') || ql.includes('greed')) return "The Crypto Fear & Greed Index measures overall market sentiment on a scale of 0–100:\n\n• 0–25 = Extreme Fear 🔴 (market is very pessimistic, could be a buying opportunity)\n• 25–45 = Fear 🟠\n• 45–55 = Neutral 🟡\n• 55–75 = Greed 🟢\n• 75–100 = Extreme Greed 🟢 (market is very optimistic, could signal a top)\n\nWarren Buffett's famous rule applies here: 'Be greedy when others are fearful, and fearful when others are greedy.'";
  if (ql.includes('market cap')) return "Market capitalisation (market cap) = current price × total circulating supply.\n\nIt tells you the total value of all coins in existence:\n• Bitcoin: ~$1 Trillion+\n• Total crypto market: ~$2–3 Trillion\n\nA higher market cap generally means a more established, less volatile coin. Small-cap coins can have huge gains but also huge losses. Market cap is more useful than price alone — a $1 coin with 1 trillion supply is worth more than a $50,000 coin with 21 million supply.";
  if (ql.includes('buy') || ql.includes('invest')) return "Whether now is a good time to invest depends on many factors:\n\n✅ Potential positives: Institutional adoption is growing, Bitcoin ETFs approved in 2024, halving events historically boost prices\n\n❌ Risks: Crypto is extremely volatile (50-80% drops are common), regulatory risks exist globally, it's a high-risk asset class\n\n💡 Common strategies:\n• Dollar Cost Averaging (DCA) — invest small fixed amounts regularly\n• Only invest what you can afford to lose completely\n• Never put your savings into crypto\n\n⚠ This is demo mode. Connect an OpenAI API key for live AI analysis with real market data.";
  return "Great question! In demo mode, I can answer general crypto questions. For live AI analysis with real-time market data and personalised insights, please add your OpenAI API key using the 'Change Key' button above.\n\nTry asking me about: Bitcoin, Ethereum, market cap, the Fear & Greed index, or whether to invest!";
}

// ─── REFRESH ─────────────────────────────────────────────────
document.getElementById('refreshBtn').addEventListener('click', () => {
  const btn = document.getElementById('refreshBtn');
  btn.classList.add('spinning');
  Object.keys(CACHE).forEach(k => delete CACHE[k]);
  Promise.all([loadGlobalStats(), loadTopCoins()]).finally(() => {
    btn.classList.remove('spinning');
    document.getElementById('lastUpdated').textContent = 'Updated: ' + new Date().toLocaleTimeString();
    toast('✓ Data refreshed!');
  });
});

// ─── INIT ────────────────────────────────────────────────────
async function init() {
  try {
    await Promise.all([loadGlobalStats(), loadTopCoins()]);
    document.getElementById('lastUpdated').textContent = 'Updated: ' + new Date().toLocaleTimeString();
    // Auto-load chart on chart page visit
    document.querySelector('[data-page="chart"]')?.addEventListener('click', () => {
      if (!state.priceChart) loadPriceChart(state.currentCoin, state.currentDays);
    });
    // Auto-refresh portfolio when visiting
    document.querySelector('[data-page="portfolio"]')?.addEventListener('click', renderPortfolio);
  } catch(e) {
    console.error('Init error:', e);
  }

  // Auto-refresh every 60s
  setInterval(() => {
    Object.keys(CACHE).forEach(k => delete CACHE[k]);
    loadGlobalStats();
    loadTopCoins();
    document.getElementById('lastUpdated').textContent = 'Updated: ' + new Date().toLocaleTimeString();
  }, REFRESH_MS);
}

init();
