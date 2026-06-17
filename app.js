'use strict';

// ─── CONFIG ─────────────────────────────────────────────
const COINGECKO  = 'https://api.coingecko.com/api/v3';
const FNG_API    = 'https://api.alternative.me/fng/?limit=1';
const FINNHUB    = 'https://finnhub.io/api/v1';
const FINNHUB_KEY = 'd8p663pr01qp954vfhhgd8p663pr01qp954vfhi0';
const REFRESH_MS = 60000;
const CACHE      = {};
const CACHE_TTL  = 45000;

// Pre-defined stocks with company metadata
const STOCKS = [
  { symbol:'AAPL',  name:'Apple',       domain:'apple.com',       sector:'Technology' },
  { symbol:'MSFT',  name:'Microsoft',   domain:'microsoft.com',   sector:'Technology' },
  { symbol:'GOOGL', name:'Alphabet',    domain:'google.com',      sector:'Technology' },
  { symbol:'AMZN',  name:'Amazon',      domain:'amazon.com',      sector:'Consumer' },
  { symbol:'NVDA',  name:'NVIDIA',      domain:'nvidia.com',      sector:'Technology' },
  { symbol:'TSLA',  name:'Tesla',       domain:'tesla.com',       sector:'Auto' },
  { symbol:'META',  name:'Meta',        domain:'meta.com',        sector:'Technology' },
  { symbol:'NFLX',  name:'Netflix',     domain:'netflix.com',     sector:'Media' },
  { symbol:'AMD',   name:'AMD',         domain:'amd.com',         sector:'Technology' },
  { symbol:'JPM',   name:'JPMorgan',    domain:'jpmorganchase.com',sector:'Finance' },
  { symbol:'V',     name:'Visa',        domain:'visa.com',        sector:'Finance' },
  { symbol:'MA',    name:'Mastercard',  domain:'mastercard.com',  sector:'Finance' },
  { symbol:'DIS',   name:'Disney',      domain:'thewaltdisneycompany.com', sector:'Media' },
  { symbol:'PYPL',  name:'PayPal',      domain:'paypal.com',      sector:'Finance' },
  { symbol:'COIN',  name:'Coinbase',    domain:'coinbase.com',    sector:'Finance' },
  { symbol:'UBER',  name:'Uber',        domain:'uber.com',        sector:'Transport' },
  { symbol:'SBUX',  name:'Starbucks',   domain:'starbucks.com',   sector:'Consumer' },
  { symbol:'GME',   name:'GameStop',    domain:'gamestop.com',    sector:'Retail' },
  { symbol:'INTC',  name:'Intel',       domain:'intel.com',       sector:'Technology' },
  { symbol:'BAC',   name:'Bank of America', domain:'bankofamerica.com', sector:'Finance' },
];

// ─── STATE ──────────────────────────────────────────────
const state = {
  topCoins:       [],
  allMarkets:     [],
  portfolio:      JSON.parse(localStorage.getItem('cv_portfolio')   || '[]'),
  portHistory:    JSON.parse(localStorage.getItem('cv_port_hist')   || '[]'),
  openaiKey:      localStorage.getItem('cv_openai_key') || '',
  chatHistory:    [],
  tradingChatHistory: [],
  priceChart:     null,
  pieChart:       null,
  historyChart:   null,
  currentCoin:    'bitcoin',
  currentDays:    7,
  chartType:      'line',
  demoMode:       false,
  rateLimited:    false,
  rateTimer:      null,
  lastSignals:    null,
  signalType:     'momentum',
  chartInitialized: false,
};

// ─── DYNAMIC NAV OFFSET (rate banner can shift things) ─
function updateNavOffset() {
  const bannerVisible = document.getElementById('rateBanner').style.display !== 'none';
  const bannerH = bannerVisible ? 42 : 0;
  const root = document.documentElement;
  const tickerH = 34, navH = 62;
  document.getElementById('tickerBar').style.top  = bannerH + 'px';
  document.getElementById('mainNav').style.top    = (bannerH + tickerH) + 'px';
  document.getElementById('mobileMenu').style.top = (bannerH + tickerH + navH) + 'px';
  document.querySelectorAll('.page').forEach(p => {
    p.style.paddingTop = (bannerH + tickerH + navH + 32) + 'px';
  });
}
updateNavOffset();

// ─── NAVIGATION ──────────────────────────────────────────
const pages   = document.querySelectorAll('.page');
const navBtns = document.querySelectorAll('.nav-btn');

function showPage(name) {
  pages.forEach(p   => p.classList.toggle('active', p.id === `page-${name}`));
  navBtns.forEach(b => b.classList.toggle('active', b.dataset.page === name));
  document.getElementById('mobileMenu').classList.remove('open');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (name === 'chart' && !state.chartInitialized) {
    state.chartInitialized = true;
    loadPriceChart(state.currentCoin, state.currentDays);
  }
  if (name === 'portfolio') renderPortfolio();
}

document.querySelectorAll('[data-page]').forEach(el =>
  el.addEventListener('click', () => showPage(el.dataset.page))
);
document.getElementById('hamburger').addEventListener('click', () =>
  document.getElementById('mobileMenu').classList.toggle('open')
);

// ─── TOAST ──────────────────────────────────────────────
function toast(msg, ms = 2500) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), ms);
}

// ─── HELPERS ────────────────────────────────────────────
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

// ─── RATE LIMIT HANDLING ─────────────────────────────────
function showRateBanner(seconds = 62) {
  state.rateLimited = true;
  const banner = document.getElementById('rateBanner');
  const countdown = document.getElementById('rateCountdown');
  const liveDot = document.getElementById('liveDot');
  const liveLabel = document.getElementById('liveLabel');
  banner.style.display = 'flex';
  liveDot.classList.add('error');
  liveLabel.classList.add('error');
  liveLabel.textContent = 'LIMITED';
  updateNavOffset();

  let secs = seconds;
  countdown.textContent = secs;
  if (state.rateTimer) clearInterval(state.rateTimer);
  state.rateTimer = setInterval(() => {
    secs--;
    countdown.textContent = secs;
    if (secs <= 0) {
      clearInterval(state.rateTimer);
      hideRateBanner();
      retryFetch();
    }
  }, 1000);
}

function hideRateBanner() {
  state.rateLimited = false;
  const banner = document.getElementById('rateBanner');
  const liveDot = document.getElementById('liveDot');
  const liveLabel = document.getElementById('liveLabel');
  banner.style.display = 'none';
  liveDot.classList.remove('error');
  liveLabel.classList.remove('error');
  liveLabel.textContent = 'LIVE';
  if (state.rateTimer) clearInterval(state.rateTimer);
  updateNavOffset();
}

document.getElementById('rateBannerClose').addEventListener('click', hideRateBanner);
document.getElementById('rateRetryBtn').addEventListener('click', () => {
  hideRateBanner();
  clearCache();
  retryFetch();
});

function retryFetch() {
  clearCache();
  Promise.all([loadGlobalStats(), loadTopCoins()]).then(() => {
    document.getElementById('lastUpdated').textContent = 'Updated: ' + new Date().toLocaleTimeString();
    toast('✓ Data refreshed!');
  });
}

// ─── CACHE ──────────────────────────────────────────────
function clearCache() { Object.keys(CACHE).forEach(k => delete CACHE[k]); }

async function fetchWithCache(url, ttl = CACHE_TTL) {
  const now = Date.now();
  if (CACHE[url] && now - CACHE[url].ts < ttl) return CACHE[url].data;
  const res = await fetch(url);
  if (res.status === 429) {
    const retryAfter = parseInt(res.headers.get('Retry-After') || '62');
    showRateBanner(retryAfter);
    throw new Error('RATE_LIMITED');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  CACHE[url] = { data, ts: now };
  return data;
}

// ─── TICKER ─────────────────────────────────────────────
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
  document.getElementById('tickerTrack').innerHTML = items + items;
}

// ─── GLOBAL STATS ────────────────────────────────────────
async function loadGlobalStats() {
  try {
    const [global, fng] = await Promise.all([
      fetchWithCache(`${COINGECKO}/global`),
      fetchWithCache(FNG_API, 300000),
    ]);
    const d   = global.data;
    const mcap = d.total_market_cap.usd;
    const mcapChange = d.market_cap_change_percentage_24h_usd;
    const vol    = d.total_volume.usd;
    const btcDom = d.market_cap_percentage.btc;

    document.getElementById('globalStats').innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Total Market Cap</div>
        <div class="stat-value">${fmt(mcap)}</div>
        <div class="stat-change ${pctClass(mcapChange)}">${fmtPct(mcapChange)} (24h)</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">24h Volume</div>
        <div class="stat-value">${fmt(vol)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">BTC Dominance</div>
        <div class="stat-value">${btcDom.toFixed(1)}%</div>
        <div class="dominance-bar-wrap"><div class="dominance-bar" style="width:${btcDom.toFixed(1)}%"></div></div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Fear & Greed Index</div>
        <div class="fng-wrap">
          <div class="fng-value" style="color:${fngColor(parseInt(fng.data[0].value))}">${fng.data[0].value}</div>
          <div class="fng-label" style="color:${fngColor(parseInt(fng.data[0].value))}">${fng.data[0].value_classification}</div>
        </div>
        <div class="fng-bar-wrap"><div class="fng-bar" style="left:${fng.data[0].value}%"></div></div>
      </div>`;
  } catch(e) {
    if (e.message !== 'RATE_LIMITED') console.warn('Global stats error:', e.message);
  }
}

function fngColor(v) {
  if (v <= 25) return '#ef4444';
  if (v <= 45) return '#f59e0b';
  if (v <= 55) return '#eab308';
  if (v <= 75) return '#22c55e';
  return '#10b981';
}

// ─── TOP COINS ───────────────────────────────────────────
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
    if (state.rateLimited) hideRateBanner();
  } catch(e) {
    if (e.message !== 'RATE_LIMITED') {
      console.warn('Top coins error:', e.message);
      document.getElementById('topCoinsGrid').innerHTML =
        '<div class="loading-state">⚠ Could not load data. Check your connection.</div>';
    }
  }
}

function renderTopCoinsGrid(coins) {
  document.getElementById('topCoinsGrid').innerHTML = coins.map(c => {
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
  const sorted  = [...coins].sort((a,b) => b.price_change_percentage_24h - a.price_change_percentage_24h);
  const gainers = sorted.slice(0, 5);
  const losers  = sorted.slice(-5).reverse();
  const row = (c, cls) => `<div class="mover-row" onclick="openCoinChart('${c.id}')">
    <img src="${c.image}" alt="${c.symbol}" class="mover-logo" onerror="this.style.display='none'">
    <div class="mover-info">
      <div class="mover-sym">${c.symbol.toUpperCase()}</div>
      <div class="mover-price">${fmt(c.current_price)}</div>
    </div>
    <span class="coin-change ${cls}">${fmtPct(c.price_change_percentage_24h)}</span>
  </div>`;
  document.getElementById('gainersListEl').innerHTML = gainers.map(c => row(c,'up')).join('');
  document.getElementById('losersListEl').innerHTML  = losers.map(c => row(c,'down')).join('');
}

// ─── MARKET TABLE ────────────────────────────────────────
function renderMarketTable(coins) {
  const tbody = document.getElementById('marketTableBody');
  tbody.innerHTML = coins.map((c, i) => {
    const up24 = c.price_change_percentage_24h >= 0;
    const up7  = (c.price_change_percentage_7d_in_currency || 0) >= 0;
    return `<tr onclick="openCoinChart('${c.id}')">
      <td class="td-rank">${i + 1}</td>
      <td><div class="td-coin">
        <img src="${c.image}" alt="${c.symbol}" class="td-coin-logo" onerror="this.style.display='none'">
        <div><div class="td-coin-name">${c.name}</div><div class="td-coin-sym">${c.symbol}</div></div>
      </div></td>
      <td class="td-price">${fmt(c.current_price)}</td>
      <td><span class="coin-change ${up24?'up':'down'}">${fmtPct(c.price_change_percentage_24h)}</span></td>
      <td><span class="coin-change ${up7?'up':'down'}">${fmtPct(c.price_change_percentage_7d_in_currency)}</span></td>
      <td class="td-mcap">${fmt(c.market_cap)}</td>
      <td class="td-vol">${fmt(c.total_volume)}</td>
      <td class="sparkline-cell"><canvas id="spark-${c.id}" width="80" height="30"></canvas></td>
    </tr>`;
  }).join('');
  coins.forEach(c => {
    const canvas = document.getElementById(`spark-${c.id}`);
    if (canvas && c.sparkline_in_7d?.price?.length) {
      drawSparkline(canvas, c.sparkline_in_7d.price, (c.price_change_percentage_7d_in_currency || 0) >= 0);
    }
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
  ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
  ctx.fillStyle = isUp ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.1)';
  ctx.fill();
}

document.getElementById('marketSearch').addEventListener('input', e => {
  const q = e.target.value.toLowerCase();
  if (state.marketMode === 'stocks') {
    filterStockTable(q);
  } else {
    renderMarketTable(state.allMarkets.filter(c =>
      c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q)
    ));
  }
});

document.querySelectorAll('.mf-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mf-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const sorted = [...state.allMarkets].sort((a,b) => (b[btn.dataset.sort]||0) - (a[btn.dataset.sort]||0));
    renderMarketTable(sorted);
  });
});

// ─── CHART PAGE ──────────────────────────────────────────
window.openCoinChart = function(coinId) {
  state.currentCoin = coinId;
  document.getElementById('coinSelect').value = coinId;
  state.chartInitialized = true;
  showPage('chart');
  loadPriceChart(coinId, state.currentDays);
};

async function loadPriceChart(coinId, days) {
  document.getElementById('chartLoading').style.display = 'flex';
  try {
    const isCandle = state.chartType === 'candlestick';

    // Always fetch coin info for stats
    const coinInfo = await fetchWithCache(
      `${COINGECKO}/coins/${coinId}?localization=false&tickers=false&community_data=false&developer_data=false`
    );

    const coin  = coinInfo.market_data;
    const price = coin.current_price.usd;
    const change = coin.price_change_percentage_24h;
    document.getElementById('cciName').textContent = coinInfo.name;
    document.getElementById('cciPrice').textContent = fmt(price);
    const cciChange = document.getElementById('cciChange');
    cciChange.textContent = fmtPct(change);
    cciChange.className = 'cci-change ' + pctClass(change);
    document.getElementById('cciLogo').innerHTML =
      `<img src="${coinInfo.image.large}" style="width:40px;height:40px;border-radius:50%;object-fit:cover">`;

    document.getElementById('chartStats').innerHTML = [
      { label: 'Market Cap',    value: fmt(coin.market_cap.usd) },
      { label: '24h Volume',    value: fmt(coin.total_volume.usd) },
      { label: '24h High',      value: fmt(coin.high_24h.usd) },
      { label: '24h Low',       value: fmt(coin.low_24h.usd) },
      { label: 'All Time High', value: fmt(coin.ath.usd) },
      { label: 'Circulating',   value: coin.circulating_supply ? coin.circulating_supply.toLocaleString() : '—' },
    ].map(s => `<div class="cs-card"><div class="cs-label">${s.label}</div><div class="cs-value">${s.value}</div></div>`).join('');

    if (state.priceChart) { state.priceChart.destroy(); state.priceChart = null; }
    const canvas = document.getElementById('priceChart');
    const ctx    = canvas.getContext('2d');

    if (isCandle) {
      // ── CANDLESTICK ──
      const ohlc = await fetchWithCache(
        `${COINGECKO}/coins/${coinId}/ohlc?vs_currency=usd&days=${days}`
      );

      const isUp = ohlc.length > 1 && ohlc[ohlc.length-1][4] >= ohlc[0][1];

      const candleData = ohlc.map(d => ({
        x: d[0],
        o: d[1],
        h: d[2],
        l: d[3],
        c: d[4],
      }));

      state.priceChart = new Chart(ctx, {
        type: 'candlestick',
        data: {
          datasets: [{
            label: coinInfo.name,
            data: candleData,
            color: {
              up:   '#10b981',
              down: '#ef4444',
              unchanged: '#9ca3af',
            },
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: true,
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: '#0f1a2e',
              borderColor: 'rgba(59,130,246,0.3)',
              borderWidth: 1,
              titleColor: '#7ba4f8',
              bodyColor: '#e2eaf8',
              callbacks: {
                label: ctx => {
                  const d = ctx.raw;
                  return [`O: ${fmt(d.o)}`, `H: ${fmt(d.h)}`, `L: ${fmt(d.l)}`, `C: ${fmt(d.c)}`];
                },
              },
            },
          },
          scales: {
            x: {
              type: 'timeseries',
              ticks: { color: 'rgba(226,234,248,0.4)', font: { size: 10, family: 'Inter' }, maxTicksLimit: 6 },
              grid: { color: 'rgba(255,255,255,0.04)' },
            },
            y: {
              position: 'right',
              ticks: { color: 'rgba(226,234,248,0.4)', font: { size: 10, family: 'Space Mono' }, callback: v => fmt(v, 0) },
              grid: { color: 'rgba(255,255,255,0.04)' },
            },
          },
        },
      });
    } else {
      // ── LINE CHART ──
      const chartData = await fetchWithCache(
        `${COINGECKO}/coins/${coinId}/market_chart?vs_currency=usd&days=${days}`
      );
      const prices = chartData.prices;
      const labels = prices.map(p => {
        const d = new Date(p[0]);
        return days <= 1  ? d.toLocaleTimeString('en',{hour:'2-digit',minute:'2-digit'})
             : d.toLocaleDateString('en',{month:'short',day:'numeric'});
      });
      const vals = prices.map(p => p[1]);
      const isUp = vals[vals.length-1] >= vals[0];
      const color = isUp ? '#10b981' : '#ef4444';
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
              callbacks: { label: ctx => fmt(ctx.raw) },
            },
          },
          scales: {
            x: {
              ticks: { color: 'rgba(226,234,248,0.4)', font: { size: 10, family: 'Inter' }, maxTicksLimit: days <= 1 ? 8 : 7 },
              grid: { color: 'rgba(255,255,255,0.04)' },
            },
            y: {
              position: 'right',
              ticks: { color: 'rgba(226,234,248,0.4)', font: { size: 10, family: 'Space Mono' }, callback: v => fmt(v, 0) },
              grid: { color: 'rgba(255,255,255,0.04)' },
            },
          },
        },
      });
    }

    document.getElementById('chartLoading').style.display = 'none';
  } catch(e) {
    if (e.message !== 'RATE_LIMITED') {
      document.getElementById('chartLoading').innerHTML =
        '<div class="chart-loading-inner" style="color:var(--red)">⚠ Could not load chart. Try refreshing.</div>';
    }
  }
}

// Time range buttons
document.querySelectorAll('.tr-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tr-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.currentDays = parseInt(btn.dataset.days);
    if (state.chartInitialized) loadPriceChart(state.currentCoin, state.currentDays);
  });
});

// Chart type toggle
document.querySelectorAll('.ct-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.ct-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.chartType = btn.dataset.type;
    if (state.chartInitialized) loadPriceChart(state.currentCoin, state.currentDays);
  });
});

document.getElementById('coinSelect').addEventListener('change', e => {
  state.currentCoin = e.target.value;
  if (state.chartInitialized) loadPriceChart(state.currentCoin, state.currentDays);
});

// ─── PORTFOLIO ───────────────────────────────────────────
const PIE_COLORS = ['#3b82f6','#10b981','#f59e0b','#8b5cf6','#ef4444','#06b6d4','#f472b6','#a3e635','#fb923c','#e879f9'];

function savePortfolio() {
  localStorage.setItem('cv_portfolio', JSON.stringify(state.portfolio));
}

function savePortfolioSnapshot(totalValue) {
  if (totalValue <= 0) return;
  const now   = Date.now();
  const today = new Date().toDateString();
  // Replace today's snapshot if it exists, else append
  const hist  = state.portHistory.filter(s => new Date(s.ts).toDateString() !== today);
  hist.push({ ts: now, value: totalValue });
  // Keep last 60 days
  state.portHistory = hist.slice(-60);
  localStorage.setItem('cv_port_hist', JSON.stringify(state.portHistory));
}

function renderPortfolioHistoryChart() {
  const hist = state.portHistory;
  const wrap = document.getElementById('portfolioHistoryWrap');
  if (hist.length < 2) { wrap.style.display = 'none'; return; }
  wrap.style.display = 'block';

  const labels = hist.map(h => new Date(h.ts).toLocaleDateString('en',{month:'short',day:'numeric'}));
  const vals   = hist.map(h => h.value);
  const isUp   = vals[vals.length-1] >= vals[0];
  const color  = isUp ? '#10b981' : '#ef4444';

  if (state.historyChart) state.historyChart.destroy();
  const ctx = document.getElementById('portfolioHistoryChart').getContext('2d');
  const gradient = ctx.createLinearGradient(0,0,0,180);
  gradient.addColorStop(0, isUp ? 'rgba(16,185,129,0.2)' : 'rgba(239,68,68,0.2)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');

  state.historyChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        data: vals,
        borderColor: color,
        borderWidth: 2,
        backgroundColor: gradient,
        fill: true,
        pointRadius: 3,
        pointBackgroundColor: color,
        tension: 0.3,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#0f1a2e',
          borderColor: 'rgba(59,130,246,0.3)',
          borderWidth: 1,
          callbacks: { label: ctx => fmt(ctx.raw) },
        },
      },
      scales: {
        x: { ticks: { color: 'rgba(226,234,248,0.4)', font: { size: 10 } }, grid: { display: false } },
        y: {
          ticks: { color: 'rgba(226,234,248,0.4)', font: { size: 10, family: 'Space Mono' }, callback: v => fmt(v,0) },
          grid: { color: 'rgba(255,255,255,0.04)' },
        },
      },
    },
  });
}

async function renderPortfolio() {
  const list = document.getElementById('portfolioList');
  if (!state.portfolio.length) {
    list.innerHTML = '<div class="empty-state">No holdings yet. Add your first coin above!</div>';
    document.getElementById('portfolioTotal').textContent = '$0.00';
    document.getElementById('portfolioPnl').textContent = '';
    if (state.pieChart) { state.pieChart.destroy(); state.pieChart = null; }
    document.getElementById('portfolioHistoryWrap').style.display = 'none';
    return;
  }

  const ids = [...new Set(state.portfolio.map(h => h.id))].join(',');
  let prices = {};
  try {
    prices = await fetchWithCache(`${COINGECKO}/simple/price?ids=${ids}&vs_currencies=usd`);
  } catch(e) { if (e.message !== 'RATE_LIMITED') console.warn('Portfolio price error'); }

  let totalCurrent = 0, totalCost = 0;
  const rows = state.portfolio.map((h, idx) => {
    const cp     = prices[h.id]?.usd || h.buyPrice;
    const curVal = cp * h.amount;
    const costVal= h.buyPrice * h.amount;
    const pnl    = curVal - costVal;
    const pnlPct = costVal ? (pnl / costVal) * 100 : 0;
    totalCurrent += curVal;
    totalCost    += costVal;
    return { h, cp, curVal, pnl, pnlPct, idx };
  });

  const totalPnl    = totalCurrent - totalCost;
  const totalPnlPct = totalCost ? (totalPnl / totalCost) * 100 : 0;
  document.getElementById('portfolioTotal').textContent = fmt(totalCurrent);
  const pnlEl = document.getElementById('portfolioPnl');
  pnlEl.textContent = `${fmtPct(totalPnlPct)}  (${totalPnl >= 0 ? '+' : ''}${fmt(totalPnl)})`;
  pnlEl.className = 'pt-pnl ' + pctClass(totalPnl);

  // Save history snapshot
  savePortfolioSnapshot(totalCurrent);
  renderPortfolioHistoryChart();

  const coinMeta = {};
  state.allMarkets.forEach(c => { coinMeta[c.id] = c; });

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
        <div class="holding-pnl ${pctClass(pnl)}">${fmtPct(pnlPct)} (${pnl >= 0?'+':''}${fmt(pnl)})</div>
      </div>
      <button class="holding-del" onclick="deleteHolding(${idx})" title="Remove">✕</button>
    </div>`;
  }).join('');

  // Pie
  if (state.pieChart) state.pieChart.destroy();
  const pieData   = rows.map(r => r.curVal);
  const pieLabels = rows.map(r => r.h.symbol.toUpperCase());
  const pieCtx    = document.getElementById('portfolioPieChart').getContext('2d');
  state.pieChart  = new Chart(pieCtx, {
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
          callbacks: { label: ctx => `${ctx.label}: ${fmt(ctx.raw)} (${((ctx.raw/totalCurrent)*100).toFixed(1)}%)` },
        },
      },
      cutout: '65%',
    },
  });

  document.getElementById('portfolioLegend').innerHTML = pieLabels.map((l,i) =>
    `<div class="legend-item">
       <div class="legend-dot" style="background:${PIE_COLORS[i]}"></div>
       ${l} — ${((pieData[i]/totalCurrent)*100).toFixed(1)}%
     </div>`
  ).join('');
}

window.deleteHolding = function(idx) {
  state.portfolio.splice(idx, 1);
  savePortfolio();
  renderPortfolio();
};

document.getElementById('addHoldingBtn').addEventListener('click', async () => {
  const select   = document.getElementById('addCoinSelect');
  const amount   = parseFloat(document.getElementById('addAmount').value);
  const buyPrice = parseFloat(document.getElementById('addBuyPrice').value);
  if (!amount || !buyPrice || amount <= 0 || buyPrice <= 0) { toast('⚠ Please fill in amount and buy price'); return; }
  const coinId   = select.value;
  const coinName = select.options[select.selectedIndex].text;
  const symbol   = coinName.match(/\(([^)]+)\)/)?.[1] || coinId.slice(0,4).toUpperCase();
  const name     = coinName.replace(/\s*\([^)]+\)/, '');
  state.portfolio.push({ id: coinId, name, symbol, amount, buyPrice });
  savePortfolio();
  document.getElementById('addAmount').value = '';
  document.getElementById('addBuyPrice').value = '';
  toast('✓ Added to portfolio!');
  await renderPortfolio();
});

// ─── AI INSIGHTS ─────────────────────────────────────────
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
  document.getElementById('aiKeyWrap').style.display  = 'flex';
  document.getElementById('aiChatWrap').style.display = 'none';
});

function showAIChat() {
  document.getElementById('aiKeyWrap').style.display  = 'none';
  document.getElementById('aiChatWrap').style.display = 'flex';
}

if (state.openaiKey) showAIChat();

// AI Tabs
document.querySelectorAll('.ai-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.ai-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.ai-tab-content').forEach(c => c.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(`tabContent${tab.dataset.tab.charAt(0).toUpperCase() + tab.dataset.tab.slice(1)}`).classList.add('active');
  });
});

// Chat suggestions
document.querySelectorAll('.suggestion-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.getElementById('chatInput').value = btn.dataset.q;
    sendChatMessage();
  });
});

document.getElementById('sendBtn').addEventListener('click', sendChatMessage);
document.getElementById('chatInput').addEventListener('keydown', e => { if (e.key==='Enter') sendChatMessage(); });

function buildMarketContext() {
  const coins = state.topCoins.slice(0, 10);
  if (!coins.length) return '';
  const topList = coins.map(c =>
    `${c.name} (${c.symbol.toUpperCase()}): $${c.current_price.toLocaleString()} — 24h: ${fmtPct(c.price_change_percentage_24h)}, Vol: ${fmt(c.total_volume)}`
  ).join('\n');
  const fngEl = document.querySelector('.fng-value');
  const mcapEl = document.querySelector('#globalStats .stat-value');
  return `\n\n[LIVE MARKET DATA — ${new Date().toUTCString()}]\nTotal Market Cap: ${mcapEl?.textContent || '—'}\nFear & Greed Index: ${fngEl?.textContent || '—'}\nTop Coins:\n${topList}`;
}

async function callOpenAI(messages, systemMsg) {
  if (state.demoMode || !state.openaiKey) return null;
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${state.openaiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [{ role: 'system', content: systemMsg }, ...messages],
      temperature: 0.7,
      max_tokens: 700,
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message);
  return data.choices[0].message.content;
}

async function sendChatMessage() {
  const input = document.getElementById('chatInput');
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  addChatMsg('user', q, 'chatMessages');
  const typingId = addTypingIndicator('chatMessages');
  document.getElementById('sendBtn').disabled = true;

  let reply;
  if (state.demoMode || !state.openaiKey) {
    await new Promise(r => setTimeout(r, 1000));
    reply = getDemoResponse(q);
  } else {
    const context = buildMarketContext();
    const systemMsg = `You are CryptoVerse AI, an expert cryptocurrency market analyst. Explain clearly for all experience levels. You have access to live market data below. Always include a brief risk disclaimer when discussing investment.\n${context}`;
    state.chatHistory.push({ role: 'user', content: q });
    try {
      reply = await callOpenAI(state.chatHistory.slice(-10), systemMsg);
      state.chatHistory.push({ role: 'assistant', content: reply });
    } catch(e) {
      reply = `⚠ Error: ${e.message}. Check your API key.`;
    }
  }

  removeTypingIndicator(typingId);
  addChatMsg('assistant', reply, 'chatMessages');
  document.getElementById('sendBtn').disabled = false;
}

function addChatMsg(role, text, containerId) {
  const msgs = document.getElementById(containerId);
  const div  = document.createElement('div');
  div.className = `chat-msg ${role}`;
  div.innerHTML = `
    <div class="msg-avatar">${role==='assistant' ? '◈' : '✦'}</div>
    <div class="msg-bubble">${text.replace(/\n/g,'<br>').replace(/\*\*(.*?)\*\*/g,'<strong>$1</strong>')}</div>`;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
}

function addTypingIndicator(containerId) {
  const msgs = document.getElementById(containerId);
  const id   = 'typing-' + Date.now();
  const div  = document.createElement('div');
  div.className = 'chat-msg assistant';
  div.id = id;
  div.innerHTML = `<div class="msg-avatar">◈</div>
    <div class="msg-bubble typing"><div class="typing-dot"></div><div class="typing-dot"></div><div class="typing-dot"></div></div>`;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
  return id;
}

function removeTypingIndicator(id) { document.getElementById(id)?.remove(); }

function getDemoResponse(q) {
  const ql = q.toLowerCase();
  if (ql.includes('bitcoin')||ql.includes('btc')) return "**Bitcoin (BTC)** is the world's first and largest cryptocurrency, created in 2009. It operates on a decentralised blockchain with a fixed supply of 21 million coins — often called 'digital gold'. Its price is highly volatile.\n\n⚠ Not financial advice. Crypto is high risk.";
  if (ql.includes('ethereum')||ql.includes('eth')) return "**Ethereum (ETH)** is the second largest cryptocurrency and a programmable blockchain. Most DeFi platforms, NFTs, and many tokens are built on it. It switched to Proof of Stake in 2022 (The Merge).\n\n⚠ Not financial advice.";
  if (ql.includes('fear')||ql.includes('greed')) return "The **Fear & Greed Index** measures sentiment 0–100:\n\n• 0–25 = Extreme Fear 🔴 (possible buy opportunity)\n• 25–45 = Fear 🟠\n• 45–55 = Neutral 🟡\n• 55–75 = Greed 🟢\n• 75–100 = Extreme Greed 🔥 (possible top)\n\nWarren Buffett: 'Be greedy when others are fearful.'";
  if (ql.includes('market cap')) return "**Market cap** = current price × total supply.\n\nHigher market cap = more established, less volatile.\nSmall-cap coins can have huge gains but also massive losses.";
  if (ql.includes('buy')||ql.includes('invest')) return "**Common strategies:**\n• Dollar Cost Averaging (DCA) — invest fixed amounts regularly\n• Only invest what you can afford to lose completely\n• Diversify across multiple coins\n\n⚠ Demo mode. Add your OpenAI key for live AI analysis with real market data.";
  if (ql.includes('defi')) return "**DeFi (Decentralised Finance)** is financial services built on blockchains — no banks or middlemen. You can lend, borrow, trade, and earn interest using smart contracts.\n\nKey DeFi platforms: Uniswap, Aave, Compound, MakerDAO.";
  return "I can answer general crypto questions in demo mode. Add your OpenAI API key for live analysis with real-time market data!\n\nTry asking about: Bitcoin, Ethereum, Fear & Greed Index, DeFi, or market cap.";
}

// ─── DAY TRADING SIGNALS ─────────────────────────────────
document.querySelectorAll('.st-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.st-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.signalType = btn.dataset.type;
  });
});

document.getElementById('generateSignalsBtn').addEventListener('click', generateTradingSignals);

async function generateTradingSignals() {
  const btn = document.getElementById('generateSignalsBtn');
  const btnText = document.getElementById('generateBtnText');
  btn.disabled = true;
  btnText.textContent = '⟳ Analysing market…';

  const area = document.getElementById('signalsArea');
  area.innerHTML = `<div class="signals-loading">
    <div class="spinner"></div>
    <div class="signals-loading-text">Scanning top 50 coins for ${state.signalType} signals…</div>
  </div>`;

  try {
    // Fetch top 50 coins with all data needed
    const coins = state.allMarkets.length >= 50
      ? state.allMarkets.slice(0, 50)
      : await fetchWithCache(`${COINGECKO}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=50&page=1&sparkline=true&price_change_percentage=1h,24h,7d`);

    // Calculate momentum scores
    const scored = coins.map(c => {
      const ch1h  = c.price_change_percentage_1h_in_currency  || 0;
      const ch24h = c.price_change_percentage_24h             || 0;
      const ch7d  = c.price_change_percentage_7d_in_currency  || 0;
      const volRatio = c.total_volume / (c.market_cap || 1);

      let score = 0;
      if (state.signalType === 'momentum') {
        score = (ch1h * 3) + (ch24h * 1.5) + (ch7d * 0.5) + (volRatio * 100);
      } else if (state.signalType === 'breakout') {
        score = Math.abs(ch24h) * 2 + (volRatio * 200);
      } else { // dip
        score = -ch24h * 2 - ch7d + (volRatio * 50);
      }
      return { ...c, score, ch1h, ch24h, ch7d, volRatio };
    });

    // Top movers for each signal type
    const sorted  = [...scored].sort((a,b) => b.score - a.score);
    const topCoins = sorted.slice(0, 8);

    // Build context for GPT
    const coinContext = topCoins.map((c,i) =>
      `${i+1}. ${c.name} (${c.symbol.toUpperCase()}) | Price: $${c.current_price.toLocaleString()} | 1h: ${fmtPct(c.ch1h)} | 24h: ${fmtPct(c.ch24h)} | 7d: ${fmtPct(c.ch7d)} | Vol/MCap: ${(c.volRatio*100).toFixed(2)}% | Market Cap: ${fmt(c.market_cap)}`
    ).join('\n');

    const fngEl = document.querySelector('.fng-value');
    const fng   = fngEl?.textContent || '—';

    const signalTypeDesc = {
      momentum: 'momentum-based (coins showing strong upward price and volume momentum)',
      breakout: 'breakout-based (coins showing unusual volume spikes and large price moves)',
      dip:      'dip-buying (coins that have dropped significantly but show signs of reversal)',
    }[state.signalType];

    const systemPrompt = `You are an aggressive day trading AI analyst. Your job is to provide ${signalTypeDesc} trading signals based on live market data. Be direct and specific. Always include risk levels.

LIVE MARKET DATA (${new Date().toUTCString()}):
Fear & Greed Index: ${fng}
Top candidates by signal score:
${coinContext}

For each of the TOP 5 coins, respond with EXACTLY this JSON structure (return only valid JSON, no extra text):
{
  "signals": [
    {
      "name": "Bitcoin",
      "symbol": "BTC",
      "signal": "BUY",
      "entry": "$95,000 - $96,000",
      "timeframe": "2-8 hours",
      "risk": "HIGH",
      "reasoning": "Strong momentum with volume spike...",
      "stopLoss": "$93,000",
      "target": "$99,000",
      "confidence": 72
    }
  ],
  "marketSummary": "Overall market is showing...",
  "disclaimer": "These signals are for informational purposes only..."
}

Signal must be one of: BUY, WATCH, AVOID
Risk must be one of: HIGH, VERY HIGH, EXTREME
Keep reasoning under 80 words per coin.`;

    let signals;

    if (state.demoMode || !state.openaiKey) {
      // Demo signals based on actual data
      signals = buildDemoSignals(topCoins);
    } else {
      try {
        const reply = await callOpenAI([{ role: 'user', content: 'Generate trading signals now.' }], systemPrompt);
        // Parse JSON from response
        const jsonMatch = reply.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          signals = JSON.parse(jsonMatch[0]);
          // Attach images from our coin data
          signals.signals.forEach(sig => {
            const coin = topCoins.find(c => c.symbol.toUpperCase() === sig.symbol.toUpperCase());
            if (coin) { sig.image = coin.image; sig.currentPrice = coin.current_price; }
          });
        } else {
          signals = buildDemoSignals(topCoins);
        }
      } catch(e) {
        console.warn('Signal parsing error, using computed signals:', e.message);
        signals = buildDemoSignals(topCoins);
      }
    }

    state.lastSignals = signals;
    renderSignals(signals, topCoins);
    document.getElementById('tradingChatWrap').style.display = 'block';

  } catch(e) {
    if (e.message !== 'RATE_LIMITED') {
      area.innerHTML = `<div class="signals-placeholder"><div class="signals-placeholder-icon">⚠️</div><div class="signals-placeholder-title">Error loading data</div><div class="signals-placeholder-desc">${e.message}</div></div>`;
    }
  }

  btn.disabled = false;
  btnText.textContent = '⚡ Refresh Signals';
}

function buildDemoSignals(topCoins) {
  const sigType = state.signalType;
  const signals = topCoins.slice(0, 5).map((c, i) => {
    const ch24 = c.ch24h || c.price_change_percentage_24h || 0;
    let signal, reasoning, confidence;

    if (sigType === 'momentum') {
      signal = ch24 > 5 ? 'BUY' : ch24 > 0 ? 'WATCH' : 'AVOID';
      confidence = Math.min(85, Math.max(40, 55 + ch24 * 2));
      reasoning = ch24 > 5
        ? `Strong 24h momentum of ${fmtPct(ch24)} with elevated volume. Price action suggests continued upside pressure.`
        : ch24 > 0
        ? `Mild positive momentum. Volume not conclusive. Wait for clearer breakout above key resistance.`
        : `Negative momentum. Not a suitable entry for momentum trade. Avoid until trend reverses.`;
    } else if (sigType === 'breakout') {
      signal = Math.abs(ch24) > 8 ? 'BUY' : Math.abs(ch24) > 3 ? 'WATCH' : 'AVOID';
      confidence = Math.min(80, Math.max(35, 50 + Math.abs(ch24) * 1.5));
      reasoning = `Volume-to-market-cap ratio of ${(c.volRatio*100).toFixed(2)}% indicates ${c.volRatio > 0.15 ? 'unusual activity and possible breakout' : 'normal trading activity'}.`;
    } else {
      signal = ch24 < -8 ? 'BUY' : ch24 < -3 ? 'WATCH' : 'AVOID';
      confidence = Math.min(75, Math.max(30, 60 - ch24 * 1.5));
      reasoning = ch24 < -8
        ? `Significant dip of ${fmtPct(ch24)} may present oversold bounce opportunity. Watch for volume confirmation.`
        : `Moderate pullback. Not deep enough for a high-conviction dip buy yet.`;
    }

    const price = c.current_price;
    return {
      name: c.name,
      symbol: c.symbol.toUpperCase(),
      image: c.image,
      currentPrice: price,
      signal,
      entry: `$${(price * 0.99).toLocaleString('en-US',{maximumFractionDigits:2})} - $${(price * 1.005).toLocaleString('en-US',{maximumFractionDigits:2})}`,
      timeframe: ['1-4 hours','2-8 hours','4-12 hours'][i % 3],
      risk: ['HIGH','VERY HIGH','EXTREME'][Math.min(2, Math.floor(Math.abs(ch24)/5))],
      stopLoss: `$${(price * 0.95).toLocaleString('en-US',{maximumFractionDigits:2})}`,
      target: `$${(price * (1 + Math.abs(ch24)/100 * 2)).toLocaleString('en-US',{maximumFractionDigits:2})}`,
      confidence: Math.round(confidence),
      reasoning,
    };
  });

  return {
    signals,
    marketSummary: `Showing computed ${state.signalType} signals based on live price data. Add your OpenAI API key for AI-enhanced signal analysis with deeper reasoning.`,
    disclaimer: '⚠ These are algorithmic signals for informational purposes only. Crypto day trading is extremely high risk. Not financial advice.',
  };
}

function renderSignals(data, topCoins) {
  const area = document.getElementById('signalsArea');
  const sigs = data.signals || [];
  const buys  = sigs.filter(s => s.signal === 'BUY').length;
  const watch = sigs.filter(s => s.signal === 'WATCH').length;
  const avoid = sigs.filter(s => s.signal === 'AVOID').length;

  let html = `
    <div class="signals-summary">
      <span class="sum-pill"><span class="sum-dot" style="background:var(--green)"></span> ${buys} BUY</span>
      <span class="sum-pill"><span class="sum-dot" style="background:var(--yellow)"></span> ${watch} WATCH</span>
      <span class="sum-pill"><span class="sum-dot" style="background:var(--red)"></span> ${avoid} AVOID</span>
      <span class="sum-generated">Generated ${new Date().toLocaleTimeString()}</span>
    </div>
    <div class="signals-grid">`;

  sigs.forEach(sig => {
    const sigClass = sig.signal === 'BUY' ? 'sig-buy' : sig.signal === 'WATCH' ? 'sig-watch' : 'sig-avoid';
    const riskClass = `signal-risk-${sig.risk.replace(' ','')}`;
    const coin = topCoins.find(c => c.symbol.toUpperCase() === sig.symbol) || {};
    const ch24 = coin.price_change_percentage_24h || 0;
    html += `
      <div class="signal-card ${sigClass}">
        <div class="signal-header">
          <div class="signal-coin">
            ${sig.image ? `<img src="${sig.image}" alt="${sig.symbol}" class="signal-logo" onerror="this.style.display='none'">` : ''}
            <div>
              <div class="signal-coin-name">${sig.name}</div>
              <div class="signal-coin-price">${fmt(sig.currentPrice)} <span class="coin-change ${pctClass(ch24)}" style="font-size:0.7rem">${fmtPct(ch24)}</span></div>
            </div>
          </div>
          <div class="signal-badge">${sig.signal}</div>
        </div>
        <div class="signal-stats">
          <div class="signal-stat">
            <div class="signal-stat-label">Entry Zone</div>
            <div class="signal-stat-val" style="font-size:0.75rem">${sig.entry}</div>
          </div>
          <div class="signal-stat">
            <div class="signal-stat-label">Timeframe</div>
            <div class="signal-stat-val" style="font-size:0.78rem">${sig.timeframe}</div>
          </div>
          <div class="signal-stat">
            <div class="signal-stat-label">Stop Loss</div>
            <div class="signal-stat-val down" style="font-size:0.75rem">${sig.stopLoss}</div>
          </div>
          <div class="signal-stat">
            <div class="signal-stat-label">Target</div>
            <div class="signal-stat-val up" style="font-size:0.75rem">${sig.target}</div>
          </div>
        </div>
        <div class="signal-reason">${sig.reasoning}</div>
        <div class="signal-meta">
          <span class="signal-meta-pill ${riskClass}">Risk: ${sig.risk}</span>
          <span class="signal-meta-pill">Confidence: ${sig.confidence}%</span>
          <span class="signal-meta-pill">${state.signalType.charAt(0).toUpperCase()+state.signalType.slice(1)}</span>
        </div>
      </div>`;
  });

  html += `</div>
    <div style="background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.2);border-radius:10px;padding:0.85rem 1rem;font-size:0.78rem;color:rgba(226,234,248,0.6);margin-top:0.5rem;line-height:1.55">
      ${data.disclaimer || '⚠ These signals are for informational purposes only. Never trade with money you cannot afford to lose. Not financial advice.'}
    </div>`;

  if (data.marketSummary) {
    html = `<div style="background:rgba(59,130,246,0.08);border:1px solid rgba(59,130,246,0.2);border-radius:10px;padding:0.85rem 1rem;font-size:0.85rem;color:var(--text-dim);margin-bottom:1rem">
      📊 <strong style="color:var(--text)">Market Summary:</strong> ${data.marketSummary}
    </div>` + html;
  }

  area.innerHTML = html;
}

// Trading follow-up chat
document.getElementById('tradingSendBtn').addEventListener('click', sendTradingChat);
document.getElementById('tradingChatInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') sendTradingChat();
});

async function sendTradingChat() {
  const input = document.getElementById('tradingChatInput');
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  addChatMsg('user', q, 'tradingChatMessages');
  const typingId = addTypingIndicator('tradingChatMessages');
  document.getElementById('tradingSendBtn').disabled = true;

  let reply;
  if (state.demoMode || !state.openaiKey) {
    await new Promise(r => setTimeout(r, 900));
    reply = `In demo mode I can't give real-time trading analysis. Add your OpenAI API key and I'll analyse these specific signals with deep market context.\n\nGeneral tip: Always use stop losses and never risk more than 1-2% of your portfolio on a single trade.`;
  } else {
    const signalContext = state.lastSignals
      ? `\n\nCurrent signals generated:\n${JSON.stringify(state.lastSignals.signals?.map(s=>({name:s.name,signal:s.signal,reasoning:s.reasoning})), null, 2)}`
      : '';
    const marketContext = buildMarketContext();
    const sys = `You are an aggressive day trading AI. Answer questions about the trading signals you just generated. Be specific and concise. Always remind about risk.${signalContext}${marketContext}`;
    state.tradingChatHistory.push({ role: 'user', content: q });
    try {
      reply = await callOpenAI(state.tradingChatHistory.slice(-6), sys);
      state.tradingChatHistory.push({ role: 'assistant', content: reply });
    } catch(e) {
      reply = `⚠ Error: ${e.message}`;
    }
  }

  removeTypingIndicator(typingId);
  addChatMsg('assistant', reply, 'tradingChatMessages');
  document.getElementById('tradingSendBtn').disabled = false;
}

// ─── REFRESH ────────────────────────────────────────────
document.getElementById('refreshBtn').addEventListener('click', () => {
  const btn = document.getElementById('refreshBtn');
  btn.classList.add('spinning');
  clearCache();
  Promise.all([loadGlobalStats(), loadTopCoins()]).finally(() => {
    btn.classList.remove('spinning');
    document.getElementById('lastUpdated').textContent = 'Updated: ' + new Date().toLocaleTimeString();
    toast('✓ Data refreshed!');
  });
});

// ─── STOCKS ──────────────────────────────────────────────
// Asset mode: 'crypto' or 'stocks'
state.assetMode = 'crypto';
state.marketMode = 'crypto';
state.stockQuotes = {};   // cached quotes keyed by symbol
state.currentStock = 'AAPL';

function stockLogoUrl(domain) {
  return `https://logo.clearbit.com/${domain}`;
}

function stockLogoEl(stock) {
  return `<div class="stock-logo-wrap">
    <img src="${stockLogoUrl(stock.domain)}" alt="${stock.symbol}"
      onerror="this.parentElement.textContent='${stock.symbol.slice(0,4)}'">
  </div>`;
}

async function fetchStockQuote(symbol) {
  return fetchWithCache(`${FINNHUB}/quote?symbol=${symbol}&token=${FINNHUB_KEY}`, 60000);
}

async function fetchStockCandles(symbol, resolution, fromTs, toTs) {
  return fetchWithCache(
    `${FINNHUB}/stock/candle?symbol=${symbol}&resolution=${resolution}&from=${fromTs}&to=${toTs}&token=${FINNHUB_KEY}`,
    120000
  );
}

// Fetch quotes for all stocks (sequentially to respect rate limits)
async function loadAllStockQuotes(symbols) {
  const results = {};
  for (const sym of symbols) {
    try {
      results[sym] = await fetchStockQuote(sym);
      await new Promise(r => setTimeout(r, 80)); // tiny delay between calls
    } catch(e) {
      if (e.message === 'RATE_LIMITED') break;
      results[sym] = null;
    }
  }
  state.stockQuotes = { ...state.stockQuotes, ...results };
  return results;
}

// Dashboard: Top Stocks grid (first 8)
async function loadTopStocks() {
  const grid = document.getElementById('topStocksGrid');
  const dashStocks = STOCKS.slice(0, 8);
  await loadAllStockQuotes(dashStocks.map(s => s.symbol));

  grid.innerHTML = dashStocks.map(s => {
    const q = state.stockQuotes[s.symbol];
    if (!q || q.c === 0) return `<div class="coin-card skeleton-card"><div class="sk sk-coin-top"></div><div class="sk sk-price"></div><div class="sk sk-chip"></div></div>`;
    const change = q.dp || 0;
    const up = change >= 0;
    return `<div class="coin-card" onclick="openStockChart('${s.symbol}')">
      <div class="coin-card-top">
        <div class="stock-logo-wrap" style="width:32px;height:32px;border-radius:6px">
          <img src="${stockLogoUrl(s.domain)}" alt="${s.symbol}" style="width:100%;height:100%;object-fit:contain" onerror="this.parentElement.textContent='${s.symbol.slice(0,3)}'">
        </div>
        <div class="coin-name-wrap">
          <div class="coin-sym">${s.symbol}</div>
          <div class="coin-name-sm">${s.name}</div>
        </div>
      </div>
      <div class="coin-price-val">$${q.c.toFixed(2)}</div>
      <span class="coin-change ${up?'up':'down'}">${up?'+':''}${change.toFixed(2)}%</span>
    </div>`;
  }).join('');
}

// Markets page: Stocks tab
async function loadStocksMarketTable() {
  const wrap = document.getElementById('marketTableWrap');
  wrap.innerHTML = `
    <div class="market-note"><div class="market-note-dot"></div> Stock prices via Finnhub · 15-min delay on free tier · US markets only</div>
    <div class="stock-table-wrap">
      <table class="stock-table">
        <thead><tr><th>#</th><th>Company</th><th>Price</th><th>Change</th><th>% Change</th><th>High</th><th>Low</th><th>Prev Close</th></tr></thead>
        <tbody id="stockTableBody">
          ${STOCKS.map((_,i) => `<tr class="sk-row"><td><div class="sk sk-tiny w20"></div></td><td><div class="sk-coin-cell"><div class="sk sk-circle" style="border-radius:6px"></div><div><div class="sk sk-small mb4"></div><div class="sk sk-tiny"></div></div></div></td><td><div class="sk sk-small"></div></td><td><div class="sk sk-chip w60"></div></td><td><div class="sk sk-chip w60"></div></td><td><div class="sk sk-small"></div></td><td><div class="sk sk-small"></div></td><td><div class="sk sk-small"></div></td></tr>`).join('')}
        </tbody>
      </table>
    </div>`;

  await loadAllStockQuotes(STOCKS.map(s => s.symbol));
  renderStockTable();
}

function renderStockTable() {
  const tbody = document.getElementById('stockTableBody');
  if (!tbody) return;
  tbody.innerHTML = STOCKS.map((s, i) => {
    const q = state.stockQuotes[s.symbol];
    if (!q || !q.c) return `<tr><td colspan="8" style="text-align:center;color:var(--text-dim);padding:1rem">${s.symbol} — no data</td></tr>`;
    const change  = q.d || 0;
    const changePct = q.dp || 0;
    const up = changePct >= 0;
    return `<tr onclick="openStockChart('${s.symbol}')">
      <td class="td-rank">${i+1}</td>
      <td><div class="td-coin">
        ${stockLogoEl(s)}
        <div><div class="td-coin-name">${s.name}</div><div class="td-coin-sym">${s.symbol} · ${s.sector}</div></div>
      </div></td>
      <td class="td-price">$${q.c.toFixed(2)}</td>
      <td><span class="coin-change ${up?'up':'down'}">${up?'+':''}$${Math.abs(change).toFixed(2)}</span></td>
      <td><span class="coin-change ${up?'up':'down'}">${up?'+':''}${changePct.toFixed(2)}%</span></td>
      <td class="td-mcap">$${(q.h||0).toFixed(2)}</td>
      <td class="td-mcap">$${(q.l||0).toFixed(2)}</td>
      <td class="td-vol">$${(q.pc||0).toFixed(2)}</td>
    </tr>`;
  }).join('');
}

// Market search for stocks
function filterStockTable(query) {
  const q = query.toLowerCase();
  const filtered = STOCKS.filter(s => s.name.toLowerCase().includes(q) || s.symbol.toLowerCase().includes(q));
  const tbody = document.getElementById('stockTableBody');
  if (!tbody) return;
  tbody.innerHTML = filtered.map((s, i) => {
    const qt = state.stockQuotes[s.symbol];
    if (!qt || !qt.c) return `<tr><td colspan="8" style="text-align:center;color:var(--text-dim);padding:1rem">${s.symbol} — loading…</td></tr>`;
    const change = qt.d || 0; const changePct = qt.dp || 0; const up = changePct >= 0;
    return `<tr onclick="openStockChart('${s.symbol}')">
      <td class="td-rank">${i+1}</td>
      <td><div class="td-coin">${stockLogoEl(s)}<div><div class="td-coin-name">${s.name}</div><div class="td-coin-sym">${s.symbol}</div></div></div></td>
      <td class="td-price">$${qt.c.toFixed(2)}</td>
      <td><span class="coin-change ${up?'up':'down'}">${up?'+':''}$${Math.abs(change).toFixed(2)}</span></td>
      <td><span class="coin-change ${up?'up':'down'}">${up?'+':''}${changePct.toFixed(2)}%</span></td>
      <td class="td-mcap">$${(qt.h||0).toFixed(2)}</td>
      <td class="td-mcap">$${(qt.l||0).toFixed(2)}</td>
      <td class="td-vol">$${(qt.pc||0).toFixed(2)}</td>
    </tr>`;
  }).join('');
}

// Market mode tab switching
document.querySelectorAll('.mmt-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mmt-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.marketMode = btn.dataset.mode;

    const toolbar   = document.querySelector('.markets-toolbar');
    const tableWrap = document.getElementById('marketTableWrap');
    const filters   = document.getElementById('marketFilters');

    if (state.marketMode === 'stocks') {
      filters.style.display = 'none';
      loadStocksMarketTable();
    } else {
      filters.style.display = 'flex';
      tableWrap.innerHTML = `<table class="market-table" id="marketTable">
        <thead><tr><th>#</th><th>Coin</th><th>Price</th><th>24h %</th><th>7d %</th><th>Market Cap</th><th>Volume (24h)</th><th>7d Chart</th></tr></thead>
        <tbody id="marketTableBody"></tbody></table>`;
      renderMarketTable(state.allMarkets);
    }
  });
});

// Chart asset tab switching (Crypto / Stocks)
document.querySelectorAll('.cat2-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.cat2-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.assetMode = btn.dataset.asset;

    const coinSel  = document.getElementById('coinSelect');
    const stockSel = document.getElementById('stockSelect');
    const ctToggle = document.getElementById('chartTypeToggle');

    if (state.assetMode === 'stocks') {
      coinSel.style.display  = 'none';
      stockSel.style.display = 'block';
      ctToggle.style.display = 'none'; // candlestick works differently for stocks
      loadStockChart(state.currentStock, state.currentDays);
    } else {
      coinSel.style.display  = 'block';
      stockSel.style.display = 'none';
      ctToggle.style.display = 'flex';
      if (state.chartInitialized) loadPriceChart(state.currentCoin, state.currentDays);
    }
  });
});

// Stock chart
window.openStockChart = function(symbol) {
  state.currentStock = symbol;
  state.assetMode = 'stocks';
  document.getElementById('stockSelect').value = symbol;
  document.getElementById('coinSelect').style.display  = 'none';
  document.getElementById('stockSelect').style.display = 'block';
  document.getElementById('chartTypeToggle').style.display = 'none';
  document.querySelectorAll('.cat2-btn').forEach(b => b.classList.toggle('active', b.dataset.asset === 'stocks'));
  state.chartInitialized = true;
  showPage('chart');
  loadStockChart(symbol, state.currentDays);
};

document.getElementById('stockSelect').addEventListener('change', e => {
  state.currentStock = e.target.value;
  if (state.assetMode === 'stocks') loadStockChart(state.currentStock, state.currentDays);
});

async function loadStockChart(symbol, days) {
  document.getElementById('chartLoading').style.display = 'flex';
  const toTs   = Math.floor(Date.now() / 1000);
  const fromTs = toTs - days * 86400;
  const resolution = days <= 1 ? '5' : days <= 7 ? '60' : days <= 90 ? 'D' : 'W';

  try {
    const [candles, quote] = await Promise.all([
      fetchStockCandles(symbol, resolution, fromTs, toTs),
      fetchStockQuote(symbol),
    ]);

    const stock = STOCKS.find(s => s.symbol === symbol) || { name: symbol, domain: '' };
    const price = quote.c || 0;
    const changePct = quote.dp || 0;
    const up = changePct >= 0;

    document.getElementById('cciName').textContent  = stock.name;
    document.getElementById('cciPrice').textContent = '$' + price.toFixed(2);
    const cciChange = document.getElementById('cciChange');
    cciChange.textContent = (up?'+':'') + changePct.toFixed(2) + '%';
    cciChange.className = 'cci-change ' + pctClass(changePct);
    document.getElementById('cciLogo').innerHTML =
      `<div class="stock-logo-wrap" style="width:40px;height:40px;border-radius:8px">
         <img src="${stockLogoUrl(stock.domain)}" style="width:100%;height:100%;object-fit:contain" onerror="this.parentElement.textContent='${symbol.slice(0,3)}'">
       </div>`;

    document.getElementById('chartStats').innerHTML = [
      { label: 'Current Price', value: '$' + price.toFixed(2) },
      { label: 'Day Change',    value: (up?'+':'') + '$' + Math.abs(quote.d||0).toFixed(2) },
      { label: 'Day High',      value: '$' + (quote.h||0).toFixed(2) },
      { label: 'Day Low',       value: '$' + (quote.l||0).toFixed(2) },
      { label: 'Prev Close',    value: '$' + (quote.pc||0).toFixed(2) },
      { label: 'Open',          value: '$' + (quote.o||0).toFixed(2) },
    ].map(s => `<div class="cs-card"><div class="cs-label">${s.label}</div><div class="cs-value">${s.value}</div></div>`).join('');

    if (state.priceChart) { state.priceChart.destroy(); state.priceChart = null; }
    const canvas = document.getElementById('priceChart');
    const ctx = canvas.getContext('2d');

    if (candles.s === 'ok' && candles.t?.length) {
      // Build candlestick data
      const candleData = candles.t.map((t, i) => ({
        x: t * 1000, o: candles.o[i], h: candles.h[i], l: candles.l[i], c: candles.c[i],
      }));

      const isUp = candleData[candleData.length-1].c >= candleData[0].o;
      const color = isUp ? '#10b981' : '#ef4444';
      const gradient = ctx.createLinearGradient(0, 0, 0, 400);
      gradient.addColorStop(0, isUp ? 'rgba(16,185,129,0.2)' : 'rgba(239,68,68,0.2)');
      gradient.addColorStop(1, 'rgba(0,0,0,0)');

      // Use line chart by default (candlestick via chartjs-financial if available)
      const closeVals = candleData.map(d => d.c);
      const timeLabels = candleData.map(d => {
        const dt = new Date(d.x);
        return days <= 1 ? dt.toLocaleTimeString('en',{hour:'2-digit',minute:'2-digit'})
             : dt.toLocaleDateString('en',{month:'short',day:'numeric'});
      });

      state.priceChart = new Chart(ctx, {
        type: 'line',
        data: {
          labels: timeLabels,
          datasets: [{
            data: closeVals, borderColor: color, borderWidth: 2,
            backgroundColor: gradient, fill: true,
            pointRadius: 0, pointHoverRadius: 4, tension: 0.2,
          }],
        },
        options: {
          responsive: true, maintainAspectRatio: true,
          interaction: { intersect: false, mode: 'index' },
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: '#0f1a2e', borderColor: 'rgba(59,130,246,0.3)', borderWidth: 1,
              titleColor: '#7ba4f8', bodyColor: '#e2eaf8',
              callbacks: { label: ctx => '$' + ctx.raw.toFixed(2) },
            },
          },
          scales: {
            x: { ticks: { color:'rgba(226,234,248,0.4)', font:{size:10,family:'Inter'}, maxTicksLimit: 8 }, grid:{ color:'rgba(255,255,255,0.04)' } },
            y: { position:'right', ticks:{ color:'rgba(226,234,248,0.4)', font:{size:10,family:'Space Mono'}, callback: v => '$'+v.toFixed(0) }, grid:{ color:'rgba(255,255,255,0.04)' } },
          },
        },
      });
    } else {
      document.getElementById('chartLoading').innerHTML =
        '<div class="chart-loading-inner">⚠ No chart data for this period (market may be closed)</div>';
      document.getElementById('chartLoading').style.display = 'flex';
      return;
    }

    document.getElementById('chartLoading').style.display = 'none';
  } catch(e) {
    if (e.message !== 'RATE_LIMITED') {
      document.getElementById('chartLoading').innerHTML =
        '<div class="chart-loading-inner" style="color:var(--red)">⚠ Could not load stock data. Try again.</div>';
    }
  }
}

// ─── INIT ────────────────────────────────────────────────
async function init() {
  await Promise.all([loadGlobalStats(), loadTopCoins()]);
  document.getElementById('lastUpdated').textContent = 'Updated: ' + new Date().toLocaleTimeString();
  // Load top stocks for dashboard (non-blocking)
  loadTopStocks();
  setInterval(() => {
    clearCache();
    loadGlobalStats();
    loadTopCoins();
    document.getElementById('lastUpdated').textContent = 'Updated: ' + new Date().toLocaleTimeString();
  }, REFRESH_MS);
}

init();
