/* Celeiro FIIs v1.0.0 — Aplicação Local-First (IndexedDB) */
'use strict';
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

const DB_NAME = 'celeiro_fiis_db';
const DB_VERSION = 1;
const SCHEMA_VERSION = '1.0.0';

/* Último provento mensal pago por cota (dez/2026) — base da renda estimada.
   Valores recorrentes pesquisados em 25/12/2026; não é garantia de repetição. */
let LAST_DIVIDENDS = {
  RBRY11: 1.00, SNEL11: 0.10, VRTA11: 0.85, TRXF11: 0.93, GARE11: 0.083,
  FATN11: 0.80, BRCO11: 0.91, MCCI11: 1.00, KNUQ11: 1.06, XPML11: 0.80,
  HGRU11: 0.95, BTLG11: 0.81, PMLL11: 1.00, VISC11: 0.84
};
let LAST_DIVIDENDS_LABEL = 'dez/2026';
/* Dia típico de pagamento de cada fundo (padrão observado em dez/2026) */
let PAYMENT_DAYS = {
  RBRY11: 16, SNEL11: 23, VRTA11: 15, TRXF11: 14, GARE11: 7, FATN11: 14,
  BRCO11: 14, MCCI11: 17, KNUQ11: 10, XPML11: 23, HGRU11: 14, BTLG11: 23,
  PMLL11: 14, VISC11: 14
};

const SECTOR_COLORS = {
  'Shoppings': '#c5a059', 'Logística': '#14532d', 'Papel/CRI': '#84a98c',
  'Renda urbana': '#2e7d5b', 'Escritórios': '#a67c52', 'FIAGRO': '#d4a017',
  'FI-Infra': '#52796f', 'FOF': '#6b7c8d', 'Multiestratégia': '#9a8c98'
};

const DEFAULT_TARGETS = {
  'Escritórios': 6,
  'Logística': 18,
  'Shoppings': 11,
  'Renda urbana': 15,
  'Papel/CRI': 30,
  'FIAGRO': 10,
  'FI-Infra': 10
};

/* ---------- Utilitários ---------- */
const fmtBRL = (v) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));

const fmtBRL4 = (v) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(Number(v || 0));

const fmtPct = (v) =>
  `${Number(v || 0).toFixed(1).replace('.', ',')}%`;

const todayISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

const fmtSignedBRL = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + fmtBRL(Math.abs(v));
const fmtSignedPct = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + fmtPct(Math.abs(v));
const fmtDateBR = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

const uid = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

/* ---------- Motor Financeiro (puro e testável) ---------- */
const FinanceEngine = {
  calcBuyPM(oldQty, oldPM, buyQty, buyPrice, fees = 0) {
    const oq = Number(oldQty || 0);
    const op = (oldPM === null || oldPM === undefined || oldPM === '') ? null : Number(oldPM);
    const bq = Number(buyQty || 0);
    const bp = Number(buyPrice || 0);
    const f = Number(fees || 0);
    const totalQty = oq + bq;
    if (totalQty <= 0) return { qty: 0, pm: null, cost: null };
    if (oq > 0 && op === null) return { qty: totalQty, pm: null, cost: null };
    const totalCost = oq * (op || 0) + (bq * bp + f);
    return { qty: totalQty, pm: totalCost / totalQty, cost: totalCost };
  },

  calcSell(oldQty, oldPM, sellQty, sellPrice, fees = 0) {
    const oq = Number(oldQty || 0);
    const op = (oldPM === null || oldPM === undefined || oldPM === '') ? null : Number(oldPM);
    const sq = Number(sellQty || 0);
    const sp = Number(sellPrice || 0);
    const f = Number(fees || 0);
    if (sq > oq) throw new Error('Quantidade vendida maior que a posição existente.');
    const remainingQty = oq - sq;
    const realized = (op !== null && op > 0) ? (sp * sq - f) - (op * sq) : null;
    return {
      qty: remainingQty,
      pm: remainingQty > 0 ? op : null,
      cost: (remainingQty > 0 && op !== null) ? remainingQty * op : null,
      realized
    };
  },

  calcDividendPerShare(totalReceived, qtySnapshot) {
    const q = Number(qtySnapshot || 0);
    if (q <= 0) return 0;
    return Number(totalReceived || 0) / q;
  },

  calcPositionMetrics(pos) {
    const qty = Number(pos.qty || 0);
    const pm = pos.avgPrice !== null && pos.avgPrice !== '' ? Number(pos.avgPrice) : null;
    const mp = pos.marketPrice !== null && pos.marketPrice !== '' ? Number(pos.marketPrice) : null;
    const cost = pm !== null ? qty * pm : null;
    const marketValue = mp !== null ? qty * mp : null;
    const unrealized = (mp !== null && pm !== null) ? (marketValue - cost) : null;
    const unrealizedPct = (unrealized !== null && cost > 0) ? (unrealized / cost) * 100 : null;
    const estMonthlyIncome = pos.estDivPerShare ? qty * Number(pos.estDivPerShare) : 0;
    return { qty, pm, mp, cost, marketValue, unrealized, unrealizedPct, estMonthlyIncome };
  },

  calcAnalysisScore({ quality = 0, valuation = 0, income = 0, risk = 0, growth = 0, diversification = 0 }) {
    const total =
      Math.min(25, Math.max(0, Number(quality))) +
      Math.min(25, Math.max(0, Number(valuation))) +
      Math.min(15, Math.max(0, Number(income))) +
      Math.min(15, Math.max(0, Number(risk))) +
      Math.min(10, Math.max(0, Number(growth))) +
      Math.min(10, Math.max(0, Number(diversification)));
    let label = 'Crítico';
    if (total >= 90) label = 'Excelente';
    else if (total >= 80) label = 'Muito bom';
    else if (total >= 70) label = 'Bom';
    else if (total >= 60) label = 'Regular';
    else if (total >= 40) label = 'Fraco';
    return { total, label };
  }
};

/* ---------- Camada IndexedDB ---------- */
let db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const database = e.target.result;
      const stores = ['positions', 'dividends', 'transactions', 'analyses', 'macro', 'settings'];
      stores.forEach((s) => {
        if (!database.objectStoreNames.contains(s)) {
          database.createObjectStore(s, { keyPath: 'id' });
        }
      });
    };
    req.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
}

function dbGetAll(store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function dbPut(store, item) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(item);
    tx.oncomplete = () => resolve(item);
    tx.onerror = () => reject(tx.error);
  });
}

function dbDelete(store, id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function dbClear(store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ---------- Estado em Memória ---------- */
let state = {
  positions: [],
  dividends: [],
  transactions: [],
  analyses: [],
  macro: [],
  targets: { ...DEFAULT_TARGETS }
};

async function loadState() {
  state.positions = await dbGetAll('positions');
  state.dividends = await dbGetAll('dividends');
  state.transactions = await dbGetAll('transactions');
  state.analyses = await dbGetAll('analyses');
  state.macro = await dbGetAll('macro');
  const settings = await dbGetAll('settings');
  const targetDoc = settings.find((s) => s.id === 'targets');
  state.targets = targetDoc ? targetDoc.value : { ...DEFAULT_TARGETS };
}

/* ---------- Navegação ---------- */
function nav(viewId) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  const target = document.getElementById(`view-${viewId}`);
  if (target) target.classList.add('active');

  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
  const activeBtn = document.querySelector(`.nav-btn[data-view="${viewId}"]`);
  if (activeBtn) activeBtn.classList.add('active');
  window.scrollTo({ top: 0, behavior: 'instant' });
  renderAll();
}

function toggleDrawer(open) {
  document.getElementById('drawerBackdrop').classList.toggle('open', open);
  document.getElementById('drawerSheet').classList.toggle('open', open);
}

function toggleForm(id) {
  const el = document.getElementById(id);
  el.style.display = el.style.display === 'none' ? 'block' : 'none';
}

/* ---------- Renderização ---------- */
function renderAll() {
  renderHome();
  renderPortfolio();
  renderDividends();
  renderTransactions();
  renderAnalyses();
  renderSimpleAnalysis();
  renderPriceCeilingFunds();
  renderStrategy();
  renderMacro();
}

function getPortfolioTotals() {
  let totalMarket = 0;
  let totalCost = 0;
  let varMarket = 0, varCost = 0, varCount = 0;
  let estIncome = 0;
  const bySector = {};

  state.positions.forEach((p) => {
    const m = FinanceEngine.calcPositionMetrics(p);
    if (m.marketValue !== null) {
      totalMarket += m.marketValue;
      bySector[p.sector] = (bySector[p.sector] || 0) + m.marketValue;
    }
    if (m.cost !== null) totalCost += m.cost;
    if (m.cost !== null && m.marketValue !== null) { varCost += m.cost; varMarket += m.marketValue; varCount++; }
    estIncome += m.estMonthlyIncome;
  });

  const now = new Date();
  const curMonth = todayISO().slice(0, 7);
  const curYear = todayISO().slice(0, 4);

  let divMonth = 0, divYear = 0, divAll = 0;
  state.dividends.forEach((d) => {
    const val = Number(d.totalReceived || 0);
    divAll += val;
    if (d.date && d.date.startsWith(curMonth)) divMonth += val;
    if (d.date && d.date.startsWith(curYear)) divYear += val;
  });

  return {
    totalMarket,
    totalCost,
    varCost,
    unrealized: varCount ? varMarket - varCost : null,
    varExcluded: state.positions.length - varCount,
    estIncome,
    bySector,
    divMonth,
    divYear,
    divAll,
    curYear
  };
}

function renderHome() {
  const t = getPortfolioTotals();
  const reserveHero = Number(localStorage.getItem('celeiro_reserve') || 0);
  const stocksHero = Number(localStorage.getItem('celeiro_stocks') || 0);
  document.getElementById('homeTotalValue').textContent = fmtBRL(t.totalMarket + reserveHero + stocksHero);
  const splitEl = document.getElementById('homePatrimonySplit');
  if (splitEl) {
    const parts = [`<span>🌾 Em FIIs: <strong>${fmtBRL(t.totalMarket)}</strong></span>`];
    if (reserveHero > 0) parts.push(`<span>🧺 Reserva de aporte: <strong>${fmtBRL(reserveHero)}</strong></span>`);
    if (stocksHero > 0) parts.push(`<span>📈 Outros investimentos: <strong>${fmtBRL(stocksHero)}</strong></span>`);
    splitEl.innerHTML = parts.length > 1 ? parts.join('<span>•</span>') : '<span>🌾 Tudo em FIIs</span>';
  }
  document.getElementById('homeFundCount').textContent = `${state.positions.length} ${state.positions.length === 1 ? 'fundo' : 'fundos'}`;
  document.getElementById('homeUnrealized').textContent = t.unrealized !== null
    ? `Resultado: ${fmtBRL(t.unrealized)}`
    : 'Resultado: informe PM e cotação';
  const estHint = document.getElementById('homeEstIncomeHint');
  if (estHint) estHint.textContent = t.estIncome > 0
    ? `Se repetir o provento de referência (${LAST_DIVIDENDS_LABEL})${proventosVencidos() ? ' — referência vencida, confira o valor atual' : ''}`
    : 'Toque em "Renda pelo último provento"';

  // Alertas
  const alertsEl = document.getElementById('homeAlerts');
  const alerts = [];
  if (state.positions.length === 0) {
    alerts.push('<div class="alert-info">Sua carteira está vazia. Toque em <strong>Cadastrar fundo</strong> para registrar seu Marco Zero.</div>');
  } else if (t.totalMarket > 0) {
    Object.entries(t.bySector).forEach(([sec, val]) => {
      const pct = (val / t.totalMarket) * 100;
      const target = state.targets[sec];
      if (target && pct > target + 10) {
        alerts.push(`<div class="alert-box">Concentração acima da meta em <strong>${sec}</strong>: ${fmtPct(pct)} (meta ${fmtPct(target)}).</div>`);
      }
    });
  }
  // Provento caindo hoje: registrar com um toque
  const todayD = new Date();
  state.positions.forEach((p) => {
    if (PAYMENT_DAYS[p.ticker] === todayD.getDate() && LAST_DIVIDENDS[p.ticker]) {
      const jaRegistrou = state.dividends.some((d) => d.ticker === p.ticker && (d.date || '').slice(0, 7) === todayD.toISOString().slice(0, 7));
      if (!jaRegistrou) {
        alerts.push(`<div class="alert-info">💰 Hoje é dia de provento do <strong>${esc(p.ticker)}</strong>: cerca de <strong>${fmtBRL(p.qty * LAST_DIVIDENDS[p.ticker])}</strong>. <button class="btn btn-sm btn-primary" data-action="quick-dividend" data-ticker="${esc(p.ticker)}">Registrar com um toque</button></div>`);
      }
    }
  });
  // Celebração de meta + avanço automático para a próxima da escada
  const avancou = advanceGoalIfReached(t.estIncome);
  if (avancou) {
    alerts.push(`<div class="alert-info">🎉 <strong>Meta batida: ${esc(avancou.achieved.name)} (${fmtBRL(avancou.achieved.value)}/mês)!</strong> Sua renda estimada já cobre essa meta. Nova meta na barra: <strong>${avancou.next.icon} ${esc(avancou.next.name)} — ${fmtBRL(avancou.next.value)}/mês</strong>. Efeito bola de neve ativado ❄️</div>`);
  } else {
    const goalNow = Number(localStorage.getItem('celeiro_income_goal') || 3000);
    if (t.estIncome >= goalNow && goalNow > 0) {
      alerts.push('<div class="alert-info">🎉 <strong>Meta de renda atingida!</strong> Sua renda estimada já cobre a meta que você escolheu. Efeito bola de neve ativado ❄️</div>');
    }
  }
  // Lembrete gentil de backup (mensal)
  const lastBackup = localStorage.getItem('celeiro_last_backup');
  if (state.positions.length && (!lastBackup || (Date.now() - new Date(lastBackup).getTime()) > 30 * 24 * 3600 * 1000)) {
    alerts.push('<div class="alert-info">🧺 Faz um tempinho que você não guarda um backup da carteira. <button class="btn btn-sm btn-outline" onclick="exportBackup()">Exportar backup agora</button></div>');
  }
  // Onde falta para completar a distribuição escolhida
  if (t.totalMarket > 0) {
    let faltaSec = null, faltaDiff = 0;
    Object.entries(state.targets).forEach(([sec, target]) => {
      const pct = ((t.bySector[sec] || 0) / t.totalMarket) * 100;
      if (target - pct > faltaDiff) { faltaDiff = target - pct; faltaSec = sec; }
    });
    if (faltaSec && faltaDiff >= 5) {
      alerts.push(`<div class="alert-info">🧭 Na distribuição que você escolheu, o setor mais abaixo da meta é <strong>${faltaSec}</strong> (faltam ${fmtPct(faltaDiff)}). Só uma informação para o seu próximo aporte — a decisão é sempre sua.</div>`);
    }
  }
  alertsEl.innerHTML = alerts.join('');

  // Distribuição por setor (donut + comparação com a meta)
  const distEl = document.getElementById('homeSectorDist');
  if (t.totalMarket <= 0) {
    distEl.innerHTML = '<div class="empty-state"><strong>Sem posições ainda</strong>Cadastre seus fundos para visualizar a distribuição por setor.</div>';
  } else {
    const entries = Object.entries(t.bySector).sort((x, y) => y[1] - x[1]);
    const R = 58, C = 2 * Math.PI * R;
    let acc = 0;
    const arcs = entries.map(([sec, val]) => {
      const frac = val / t.totalMarket;
      const dash = `${Math.max(0, frac * C - 2)} ${C}`;
      const off = -acc * C;
      acc += frac;
      return `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${SECTOR_COLORS[sec] || '#5b6861'}" stroke-width="17" stroke-dasharray="${dash}" stroke-dashoffset="${off}" transform="rotate(-90 70 70)"></circle>`;
    }).join('');
    const legend = entries.map(([sec, val]) => {
      const pct = (val / t.totalMarket) * 100;
      const target = state.targets[sec];
      const diff = target !== undefined ? pct - target : null;
      const diffHtml = diff === null ? '' :
        ` <span class="${Math.abs(diff) <= 5 ? 'text-muted' : (diff > 0 ? 'text-warn' : 'text-ok')}">(${diff >= 0 ? '+' : ''}${fmtPct(diff)} vs. meta ${fmtPct(target)})</span>`;
      return `<div class="list-item">
        <div class="row-between"><span><span class="sector-dot" style="background:${SECTOR_COLORS[sec] || '#5b6861'}"></span><strong>${sec}</strong></span><strong>${fmtPct(pct)}</strong></div>
        <div class="text-muted" style="margin:2px 0 4px 17px;">${fmtBRL(val)}${diffHtml}</div>
        <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, pct)}%;background:${SECTOR_COLORS[sec] || '#5b6861'}"></div>${target !== undefined ? `<div class="target-marker" style="left:${Math.min(100, target)}%" title="Meta ${fmtPct(target)}"></div>` : ''}</div>
        <div style="margin:6px 0 2px 17px; display:flex; flex-wrap:wrap; gap:6px;">${state.positions.filter((p) => p.sector === sec).map((p) => `<span class="ticker-pill">${esc(p.ticker)}</span>`).join('')}</div>
      </div>`;
    }).join('');
    distEl.innerHTML = `<div class="donut-wrap"><svg viewBox="0 0 140 140" class="donut" role="img" aria-label="Distribuição por setor">${arcs}<text x="70" y="64" text-anchor="middle" class="donut-center-label">Patrimônio</text><text x="70" y="82" text-anchor="middle" class="donut-center-value">${fmtBRL(t.totalMarket)}</text></svg></div>` + legend;
  }

  // Resultado por fundo (ganho/perda)
  const resEl = document.getElementById('homeFundResults');
  if (resEl) {
    if (state.positions.length === 0) {
      resEl.innerHTML = '<div class="empty-state"><strong>Sem posições ainda</strong>O resultado de cada fundo aparece aqui.</div>';
    } else {
      const rows = state.positions.map((p) => ({ p, m: FinanceEngine.calcPositionMetrics(p) }))
        .filter((r) => r.m.unrealized !== null)
        .sort((x, y) => y.m.unrealizedPct - x.m.unrealizedPct);
      const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.m.unrealizedPct)));
      resEl.innerHTML = rows.map(({ p, m }) => {
        const pos = m.unrealized >= 0;
        const w = Math.max(2, (Math.abs(m.unrealizedPct) / maxAbs) * 100);
        return `<div class="list-item">
          <div class="row-between"><span><span class="ticker-pill">${esc(p.ticker)}</span> <span class="text-muted">${esc(p.sector)}</span></span><strong class="${pos ? 'text-ok' : 'text-danger'}">${fmtBRL(m.unrealized)} (${fmtPct(m.unrealizedPct)})</strong></div>
          <div class="result-track"><div class="result-fill ${pos ? 'pos' : 'neg'}" style="width:${w}%"></div></div>
        </div>`;
      }).join('') || '<div class="empty-state"><strong>Informe PM e cotação</strong>Para ver o resultado por fundo.</div>';
    }
  }

  // Painel de renda: este mês, recebido, a receber, próximo mês, ano e meta
  const panel = document.getElementById('homeIncomePanel');
  if (panel) {
    const expected = t.estIncome;
    const received = t.divMonth;
    const pending = Math.max(0, expected - received);
    const pctReceived = expected > 0 ? Math.min(100, (received / expected) * 100) : 0;
    const goal = Number(localStorage.getItem('celeiro_income_goal') || 3000);
    const goalName = localStorage.getItem('celeiro_income_goal_name') || 'Minha meta';
    const reserve = Number(localStorage.getItem('celeiro_reserve') || 0);
    const goalPct = goal > 0 ? Math.min(100, (expected / goal) * 100) : 0;
    const heroGoal = document.getElementById('homeGoalBar');
    if (heroGoal) {
      heroGoal.innerHTML = `
        <div style="border-top:1px solid rgba(255,255,255,.25); margin-top:12px; padding-top:12px;">
          <div class="row-between" style="color:#fff;"><span>🎯 ${esc(goalName)}</span><strong>${fmtPct(goalPct)} da meta</strong></div>
          <div class="income-bar" style="background:rgba(255,255,255,.22); margin:8px 0 4px;"><div class="income-bar-fill" style="width:${goalPct}%; background:var(--gold-500);"></div></div>
          <div style="color:rgba(255,255,255,.85); font-size:.9em;">${expected >= goal ? 'Meta atingida! ❄️' : `Faltam ${fmtBRL(goal - expected)}/mês para chegar lá`}</div>
        </div>`;
    }
    panel.innerHTML = `
      <div class="income-grid">
        <div class="income-box"><div class="label">Previsto este mês</div><div class="val">${fmtBRL(expected)}</div></div>
        <div class="income-box"><div class="label">Já recebido no mês</div><div class="val">${fmtBRL(received)}</div></div>
        <div class="income-box"><div class="label">Ainda a receber</div><div class="val">${fmtBRL(pending)}</div></div>
        <div class="income-box"><div class="label">Recebido no ano</div><div class="val">${fmtBRL(t.divYear)}</div></div>
      </div>`;
    const mv = document.getElementById('myValuesPanel');
    if (mv) {
      const stocksDate = localStorage.getItem('celeiro_stocks_date');
      mv.innerHTML = `
      <div class="row-between"><strong>🎯 ${esc(goalName)}: ${fmtBRL(goal)}/mês</strong></div>
      <div style="display:flex;gap:8px;margin:8px 0;">
        <input id="incomeGoalName" type="text" placeholder="Nome da meta (ex.: Começar a viver)" style="flex:1;" aria-label="Nome da meta" />
        <input id="incomeGoalInput" type="text" inputmode="numeric" placeholder="Ex.: 100,00" oninput="maskMoney(this)" style="width:96px;" aria-label="Nova meta de renda mensal em reais" />
        <button class="btn btn-sm btn-primary" onclick="saveIncomeGoal()">Salvar</button>
      </div>
      <div class="goal-ladder">${GOAL_LADDER.map((g) => `
        <button class="goal-step ${expected >= g.value ? 'done' : ''} ${goal === g.value ? 'current' : ''}" data-action="set-goal" data-value="${g.value}" data-name="${esc(g.name)}">
          <span>${expected >= g.value ? '✅' : g.icon} ${g.name}</span><strong>${fmtBRL(g.value)}/mês</strong>
        </button>`).join('')}
      </div>
      <div class="divider"></div>
      <div class="row-between"><strong>🧺 Reserva de aporte: ${fmtBRL(reserve)}</strong></div>
      <div class="text-muted">Dinheiro líquido guardado na conta ou em CDB de liquidez diária, esperando a hora de virar fundo imobiliário.</div>
      <div style="display:flex;gap:8px;margin:8px 0;">
        <input id="reserveInput" type="text" inputmode="numeric" placeholder="Ex.: 20.000,00" oninput="maskMoney(this)" style="flex:1;" aria-label="Valor da reserva de aporte em reais" />
        <button class="btn btn-sm btn-outline" onclick="saveReserve()">Salvar reserva</button>
      </div>
      <div class="divider"></div>
      <div class="row-between"><strong>📈 Outros investimentos: ${fmtBRL(Number(localStorage.getItem('celeiro_stocks') || 0))}</strong></div>
      <div class="text-muted">${stocksDate ? `informado em ${stocksDate.split('-').reverse().join('/')}` : 'Ainda não informado.'} Ações, Bitcoin, previdência: coloque só o valor total, sem cadastrar um por um.</div>
      <div style="display:flex;gap:8px;margin:8px 0;">
        <input id="stocksInput" type="text" inputmode="numeric" placeholder="Ex.: 15.000,00" oninput="maskMoney(this)" style="flex:1;" aria-label="Valor total de outros investimentos em reais" />
        <button class="btn btn-sm btn-outline" onclick="saveStocks()">Salvar</button>
      </div>`;
    }
  }

  // Calendário de próximos pagamentos
  const calEl = document.getElementById('homeCalendar');
  if (calEl) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const items = state.positions
      .filter((p) => PAYMENT_DAYS[p.ticker] && LAST_DIVIDENDS[p.ticker])
      .map((p) => {
        const day = PAYMENT_DAYS[p.ticker];
        let d = new Date(today.getFullYear(), today.getMonth(), day);
        if (d < today) d = new Date(today.getFullYear(), today.getMonth() + 1, day);
        return { p, d, value: p.qty * LAST_DIVIDENDS[p.ticker] };
      })
      .sort((x, y) => x.d - y.d);
    calEl.innerHTML = items.length ? items.map(({ p, d, value }) => `
      <div class="list-item"><div class="row-between">
        <span><span class="ticker-pill">${esc(p.ticker)}</span> <span class="text-muted">${d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</span></span>
        <strong class="text-ok">${fmtBRL(value)}</strong>
      </div></div>`).join('')
      : '<div class="empty-state"><strong>Sem previsão ainda</strong>Toque em "Renda pelo último provento" para ver o calendário.</div>';
  }

  // Gráfico da renda crescendo (últimos 12 meses registrados)
  const chartEl = document.getElementById('homeIncomeChart');
  if (chartEl) {
    const byMonth = {};
    state.dividends.forEach((d) => { const k = (d.date || '').slice(0, 7); if (k) byMonth[k] = (byMonth[k] || 0) + (d.totalReceived || 0); });
    const months = Object.keys(byMonth).sort().slice(-12);
    if (!months.length) {
      chartEl.innerHTML = '<div class="empty-state"><strong>Sua colheita aparece aqui</strong>Registre os proventos recebidos e veja a renda crescer mês a mês.</div>';
    } else {
      const max = Math.max(...months.map((m) => byMonth[m]));
      chartEl.innerHTML = months.map((m) => {
        const [y, mo] = m.split('-');
        const label = new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' });
        return `<div class="list-item"><div class="row-between"><span class="text-muted">${label}</span><strong class="text-ok">${fmtBRL(byMonth[m])}</strong></div><div class="income-bar"><div class="income-bar-fill" style="width:${max ? (byMonth[m] / max) * 100 : 0}%"></div></div></div>`;
      }).join('');
    }
  }

  // Últimos proventos
  const recEl = document.getElementById('homeRecentDivs');
  const sorted = [...state.dividends].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 5);
  if (sorted.length === 0) {
    recEl.innerHTML = '<div class="empty-state"><strong>Nenhum provento registrado</strong>Quando receber um dividendo, registre em Proventos.</div>';
  } else {
    recEl.innerHTML = sorted.map((d) => `
      <div class="list-item">
        <div class="row-between">
          <div><span class="ticker-pill">${esc(d.ticker)}</span> <span class="text-muted">${fmtDateBR(d.date)}</span></div>
          <strong class="text-ok">${fmtBRL(d.totalReceived)}</strong>
        </div>
        <div class="text-muted">${d.qtySnapshot} cotas • ${fmtBRL4(d.valuePerShare)}/cota</div>
      </div>`).join('');
  }
}

function renderPortfolio() {
  const listEl = document.getElementById('portfolioList');
  if (state.positions.length === 0) {
    listEl.innerHTML = '<div class="card empty-state"><strong>Nenhuma posição cadastrada</strong>Toque em "+ Adicionar" para cadastrar seu Marco Zero.</div>';
    return;
  }
  const totalMarket = state.positions.reduce((s, p) => s + (FinanceEngine.calcPositionMetrics(p).marketValue || 0), 0);
  const tAll = getPortfolioTotals();
  const varPct = tAll.unrealized !== null && tAll.varCost > 0 ? (tAll.unrealized / tAll.varCost) * 100 : null;
  const quotesAt = localStorage.getItem('celeiro_quotes_at') || '';
  const quotesStale = localStorage.getItem('celeiro_quotes_stale') === '1';
  const totalsCard = `<div class="card">
      <div class="row-between"><strong>🌾 Totais da carteira de FIIs</strong></div>
      <div class="kpi-grid" style="margin-top:8px;">
        <div><div class="text-muted">Valor investido</div><strong>${fmtBRL(tAll.totalCost)}</strong></div>
        <div><div class="text-muted">Valor de mercado</div><strong>${fmtBRL(tAll.totalMarket)}</strong></div>
        <div><div class="text-muted">Variação</div>${tAll.unrealized !== null ? `<strong class="${tAll.unrealized >= 0 ? 'text-ok' : 'text-danger'}">${fmtSignedBRL(tAll.unrealized)} (${fmtSignedPct(varPct)})</strong>` : '<span class="text-muted">informe o preço médio</span>'}</div>
      </div>
      <div class="text-muted" style="margin-top:8px;">${quotesAt ? 'Última cotação: ' + quotesAt + '.' : 'Cotações ainda não atualizadas neste aparelho.'}${quotesStale ? ' <strong>⚠️ Cotação desatualizada — mostrando a última salva.</strong>' : ''}${tAll.varExcluded ? ` Variação calculada só com fundos que têm preço médio e cotação; ${tAll.varExcluded} fundo(s) ficaram de fora.` : ''}</div>
    </div>`;
  listEl.innerHTML = totalsCard + state.positions
    .sort((a, b) => a.ticker.localeCompare(b.ticker))
    .map((p) => {
      const m = FinanceEngine.calcPositionMetrics(p);
      const share = (totalMarket > 0 && m.marketValue !== null) ? (m.marketValue / totalMarket) * 100 : 0;
      const resHtml = m.unrealized !== null
        ? `<span class="${m.unrealized >= 0 ? 'text-ok' : 'text-danger'}">${fmtSignedBRL(m.unrealized)} (${fmtSignedPct(m.unrealizedPct)})</span>`
        : '<span class="text-muted">PM ou cotação não informado</span>';
      return `<div class="card">
        <div class="row-between">
          <div>
            <span class="ticker-pill">${esc(p.ticker)}</span>
            <span class="badge badge-neutral">${esc(p.sector)}</span>
            ${p.isDemo ? '<span class="badge badge-gold">DEMO</span>' : ''}
          </div>
          <strong>${m.marketValue !== null ? fmtBRL(m.marketValue) : 'cotação não disponível'}</strong>
        </div>
        <div class="text-muted" style="margin-top:6px;">
          ${p.name ? p.name + ' • ' : ''}${m.qty} cotas • Marco Zero: ${fmtDateBR(p.marcoZeroDate)} • Peso: ${fmtPct(share)}
        </div>
        <div class="divider"></div>
        <div class="kpi-grid" style="margin-bottom:8px;">
          <div><div class="text-muted">PM</div><strong>${m.pm !== null ? fmtBRL(m.pm) : '—'}</strong></div>
          <div><div class="text-muted">Cotação atual</div><strong>${m.mp !== null ? fmtBRL(m.mp) : 'Este fundo não atualiza sozinho. Informe o preço.'}</strong>${p.quoteDate ? `<div class="text-muted">${p.quoteDate}${quoteIsStale(p) ? ' • <strong>desatualizada</strong>' : ''}</div>` : ''}</div>
          <div><div class="text-muted">Valor investido</div><strong>${m.cost !== null ? fmtBRL(m.cost) : '—'}</strong></div>
          <div><div class="text-muted">Variação</div>${resHtml}</div>
          <div><div class="text-muted">Renda est./mês</div><strong>${fmtBRL(m.estMonthlyIncome)}</strong></div>
        </div>
        <div style="display:flex; gap:8px;">
          <button class="btn btn-sm btn-outline" data-action="edit-position" data-id="${esc(p.id)}">Editar</button>
          <button class="btn btn-sm btn-danger" data-action="delete-position" data-id="${esc(p.id)}">Excluir</button>
        </div>
      </div>`;
    }).join('');
}

function editPosition(id) {
  const p = state.positions.find((x) => x.id === id);
  if (!p) return;
  document.getElementById('posId').value = p.id;
  document.getElementById('posTicker').value = p.ticker;
  document.getElementById('posName').value = p.name || '';
  document.getElementById('posSector').value = p.sector;
  document.getElementById('posQty').value = p.qty;
  document.getElementById('posAvgPrice').value = p.avgPrice ?? '';
  document.getElementById('posMarketPrice').value = p.marketPrice ?? '';
  document.getElementById('posEstDiv').value = p.estDivPerShare ?? '';
  document.getElementById('posDate').value = p.marcoZeroDate || todayISO();
  document.getElementById('portfolioFormTitle').textContent = `Editar ${esc(p.ticker)}`;
  document.getElementById('formPortfolioCard').style.display = 'block';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function resetPortfolioForm() {
  document.getElementById('portfolioForm').reset();
  document.getElementById('posId').value = '';
  document.getElementById('posDate').value = todayISO();
  document.getElementById('portfolioFormTitle').textContent = 'Cadastrar Posição Inicial';
  document.getElementById('formPortfolioCard').style.display = 'none';
}

async function deletePosition(id) {
  if (!confirm('Remover esta posição da carteira? Os proventos históricos continuarão salvos.')) return;
  await dbDelete('positions', id);
  await loadState();
  renderAll();
  toast('Posição removida.');
}

function updateDividendPreview() {
  const posId = document.getElementById('divPosId').value;
  const total = Number(document.getElementById('divTotal').value || 0);
  const pos = state.positions.find((p) => p.id === posId);
  const qtyEl = document.getElementById('divQtyPreview');
  const box = document.getElementById('divCalcPreview');
  if (!pos) {
    qtyEl.value = '';
    box.textContent = 'Selecione o fundo e informe o valor total recebido.';
    return;
  }
  qtyEl.value = `${pos.qty} cotas`;
  if (total > 0 && pos.qty > 0) {
    const vpc = FinanceEngine.calcDividendPerShare(total, pos.qty);
    const dt = document.getElementById('divDate').value || todayISO();
    box.innerHTML = `<strong>Confirmação:</strong> Fundo: <strong>${pos.ticker}</strong> • Total: <strong>${fmtBRL(total)}</strong> • Cotas consideradas: <strong>${pos.qty}</strong> • Valor por cota: <strong>${fmtBRL4(vpc)}</strong> • Data: <strong>${fmtDateBR(dt)}</strong>`;
  } else {
    box.textContent = `Fundo ${pos.ticker} selecionado (${pos.qty} cotas). Informe o valor total recebido.`;
  }
}

function renderDividends() {
  const t = getPortfolioTotals();
  document.getElementById('divSumMonth').textContent = fmtBRL(t.divMonth);
  document.getElementById('divSumYear').textContent = fmtBRL(t.divYear);
  document.getElementById('divSumAll').textContent = fmtBRL(t.divAll);

  // Média mensal (meses com registro)
  const byMonth = {};
  const byFund = {};
  const years = new Set();
  const tickers = new Set();
  state.dividends.forEach((d) => {
    const m = (d.date || '').slice(0, 7);
    const y = (d.date || '').slice(0, 4);
    if (m) byMonth[m] = (byMonth[m] || 0) + Number(d.totalReceived || 0);
    if (y) years.add(y);
    tickers.add(d.ticker);
    byFund[d.ticker] = (byFund[d.ticker] || 0) + Number(d.totalReceived || 0);
  });
  const monthKeys = Object.keys(byMonth).sort();
  const avgMonth = monthKeys.length ? t.divAll / monthKeys.length : 0;
  document.getElementById('divAvgMonth').textContent = fmtBRL(avgMonth);

  // Select de fundos no formulário
  const sel = document.getElementById('divPosId');
  const prevSel = sel.value;
  sel.innerHTML = '<option value="">Selecione...</option>' +
    state.positions.map((p) => `<option value="${p.id}">${esc(p.ticker)} (${p.qty} cotas)</option>`).join('');
  if (prevSel) sel.value = prevSel;
  updateDividendPreview();

  // Filtros
  const fTicker = document.getElementById('filterDivTicker');
  const fYear = document.getElementById('filterDivYear');
  const curFT = fTicker.value;
  const curFY = fYear.value;
  fTicker.innerHTML = '<option value="">Todos os fundos</option>' +
    [...tickers].sort().map((tk) => `<option value="${tk}">${tk}</option>`).join('');
  fYear.innerHTML = '<option value="">Todos os anos</option>' +
    [...years].sort().reverse().map((y) => `<option value="${y}">${y}</option>`).join('');
  fTicker.value = curFT;
  fYear.value = curFY;

  // Gráfico SVG simples mensal
  const chartEl = document.getElementById('divChart');
  if (monthKeys.length === 0) {
    chartEl.innerHTML = '<div class="empty-state">Registre proventos para ver a evolução mensal.</div>';
  } else {
    const last6 = monthKeys.slice(-6);
    const maxV = Math.max(...last6.map((k) => byMonth[k]), 1);
    const w = 360, h = 150, padB = 26, padT = 18;
    const bw = Math.floor((w - 30) / last6.length) - 10;
    const bars = last6.map((k, i) => {
      const val = byMonth[k];
      const bh = Math.max(4, Math.round(((h - padB - padT) * val) / maxV));
      const x = 18 + i * (bw + 10);
      const y = h - padB - bh;
      const lbl = k.slice(5) + '/' + k.slice(2, 4);
      return `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="6" fill="#123524"></rect>
              <text x="${x + bw / 2}" y="${y - 4}" text-anchor="middle" font-size="9" fill="#5b6861">${Math.round(val)}</text>
              <text x="${x + bw / 2}" y="${h - 8}" text-anchor="middle" font-size="10" fill="#1c2420">${lbl}</text>`;
    }).join('');
    chartEl.innerHTML = `<svg class="svg-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Evolução mensal de proventos">${bars}</svg>`;
  }

  // Histórico filtrado
  const filtered = state.dividends
    .filter((d) => (!fTicker.value || d.ticker === fTicker.value) && (!fYear.value || (d.date || '').startsWith(fYear.value)))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const histEl = document.getElementById('divHistoryList');
  if (filtered.length === 0) {
    histEl.innerHTML = '<div class="empty-state">Nenhum provento encontrado para o filtro selecionado.</div>';
  } else {
    histEl.innerHTML = filtered.map((d) => `
      <div class="list-item">
        <div class="row-between">
          <div><span class="ticker-pill">${esc(d.ticker)}</span> <span class="text-muted">${fmtDateBR(d.date)}</span></div>
          <strong class="text-ok">${fmtBRL(d.totalReceived)}</strong>
        </div>
        <div class="row-between text-muted" style="margin-top:4px;">
          <span>${d.qtySnapshot} cotas salvas • ${fmtBRL4(d.valuePerShare)}/cota</span>
          <button class="btn btn-sm btn-danger" data-action="delete-dividend" data-id="${esc(d.id)}">Remover</button>
        </div>
      </div>`).join('');
  }

  // Total por fundo
  const byFundEl = document.getElementById('divByFund');
  const entries = Object.entries(byFund).sort((a, b) => b[1] - a[1]);
  byFundEl.innerHTML = entries.length === 0
    ? '<div class="text-muted">Sem registros ainda.</div>'
    : entries.map(([tk, val]) => `<div class="list-item row-between"><span class="ticker-pill">${tk}</span><strong>${fmtBRL(val)}</strong></div>`).join('');
}

async function deleteDividend(id) {
  if (!confirm('Remover este lançamento de provento?')) return;
  await dbDelete('dividends', id);
  await loadState();
  renderAll();
  toast('Provento removido.');
}

function renderTransactions() {
  const sel = document.getElementById('txPosId');
  const prev = sel.value;
  sel.innerHTML = '<option value="">Selecione...</option>' +
    state.positions.map((p) => `<option value="${p.id}">${esc(p.ticker)} (${p.qty} cotas)</option>`).join('');
  if (prev) sel.value = prev;

  const listEl = document.getElementById('txList');
  const sorted = [...state.transactions].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  if (sorted.length === 0) {
    listEl.innerHTML = '<div class="empty-state">Nenhuma compra ou venda registrada após o Marco Zero.</div>';
    return;
  }
  listEl.innerHTML = sorted.map((tx) => `
    <div class="list-item">
      <div class="row-between">
        <div>
          <span class="badge ${tx.type === 'compra' ? 'badge-ok' : 'badge-warn'}">${tx.type.toUpperCase()}</span>
          <span class="ticker-pill">${tx.ticker}</span>
        </div>
        <strong>${fmtDateBR(tx.date)}</strong>
      </div>
      <div class="text-muted" style="margin-top:4px;">
        ${tx.qty} cotas × ${fmtBRL(tx.price)} • Taxas: ${fmtBRL(tx.fees)}
        ${tx.realized !== null && tx.realized !== undefined ? ` • Resultado realizado: <strong class="${tx.realized >= 0 ? 'text-ok' : 'text-danger'}">${fmtSignedBRL(tx.realized)}</strong>` : ''}
      </div>
      <div style="margin-top:6px;"><button class="btn btn-sm btn-outline" data-action="undo-tx" data-id="${esc(tx.id)}">↩ Desfazer este registro</button></div>
    </div>`).join('');
}

async function undoTransaction(txId) {
  const tx = state.transactions.find((t) => t.id === txId);
  if (!tx) return;
  const pos = state.positions.find((p) => p.id === tx.positionId);
  if (!confirm(`Desfazer ${tx.type} de ${tx.qty} cotas de ${tx.ticker}? A posição volta ao que era antes.`)) return;
  if (pos) {
    if (tx.prevQty !== undefined) {
      pos.qty = tx.prevQty;
      pos.avgPrice = tx.prevAvgPrice;
    } else if (tx.type === 'compra') {
      const newQty = pos.qty - tx.qty;
      if (newQty < 0) { toast('Não dá para desfazer: a posição atual é menor que a compra.'); return; }
      pos.avgPrice = (newQty > 0 && pos.avgPrice !== null && pos.avgPrice !== undefined)
        ? ((pos.qty * pos.avgPrice) - (tx.qty * tx.price + (tx.fees || 0))) / newQty : null;
      pos.qty = newQty;
    } else {
      pos.qty = pos.qty + tx.qty;
    }
    await dbPut('positions', pos);
  }
  await dbDelete('transactions', txId);
  await loadState();
  renderAll();
  toast('Registro desfeito. Posição recalculada. ↩');
}

/* ---------- Preço teto (Bazin adaptado para FIIs) ---------- */
function renderPriceCeilingFunds() {
  const sel = document.getElementById('ptFund');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">Digitar manualmente</option>' + state.positions.map((p) =>
    `<option value="${esc(p.ticker)}">${esc(p.ticker)}</option>`).join('');
  if (current) sel.value = current;
}
function fillPriceCeiling() {
  const sel = document.getElementById('ptFund');
  const p = state.positions.find((x) => x.ticker === (sel && sel.value));
  if (!p) return;
  const priceEl = document.getElementById('ptPrice');
  const divEl = document.getElementById('ptDiv');
  if (priceEl && p.marketPrice) { priceEl.value = String(Math.round(p.marketPrice * 100)); maskMoney(priceEl); }
  const div = p.estDivPerShare || LAST_DIVIDENDS[p.ticker] || 0;
  if (divEl && div) { divEl.value = String(Math.round(div * 100)); maskMoney(divEl); }
  calcPriceCeiling();
}
function calcPriceCeiling() {
  const el = document.getElementById('ptResult');
  if (!el) return;
  const price = parseMoneyBR(document.getElementById('ptPrice').value);
  const div = parseMoneyBR(document.getElementById('ptDiv').value);
  const dyMin = Number(document.getElementById('ptDy').value);
  const vpc = parseMoneyBR(document.getElementById('ptVpc').value);
  if (!price || !div || !dyMin) {
    el.innerHTML = '<div class="alert-box">Preencha cotação, dividendo mensal e o rendimento mínimo que você exige.</div>';
    return;
  }
  const annual = div * 12;
  const ceiling = annual / (dyMin / 100);
  const margin = ((ceiling - price) / price) * 100;
  const dyNow = (annual / price) * 100;
  const below = price <= ceiling;
  const pvpNow = vpc > 0 ? (price / vpc).toFixed(2).replace('.', ',') : '—';
  const pvpCeil = vpc > 0 ? (ceiling / vpc).toFixed(2).replace('.', ',') : '—';
  el.innerHTML = `
    <div class="income-grid">
      <div class="income-box"><div class="label">Preço teto</div><div class="val">${fmtBRL(ceiling)}</div></div>
      <div class="income-box"><div class="label">Cotação atual</div><div class="val">${fmtBRL(price)}</div></div>
      <div class="income-box"><div class="label">Rende hoje</div><div class="val">${fmtPct(dyNow)}/ano</div></div>
      <div class="income-box"><div class="label">Margem de segurança</div><div class="val">${margin >= 0 ? '+' : ''}${fmtPct(margin)}</div></div>
    </div>
    <p style="margin:10px 0 0;">${below
      ? `🟢 <strong>Abaixo do preço teto.</strong> Pagando ${fmtBRL(price)}, o fundo rende ${fmtPct(dyNow)} ao ano, acima dos ${fmtPct(dyMin)} que você exige.`
      : `🔴 <strong>Acima do preço teto.</strong> Para render ${fmtPct(dyMin)} ao ano, o máximo seria ${fmtBRL(ceiling)}. Hoje rende ${fmtPct(dyNow)} ao ano.`}</p>
    <p class="text-muted" style="margin:6px 0 0;">P/VP atual: ${pvpNow} • P/VP no preço teto: ${pvpCeil} • Dividendo anual recorrente: ${fmtBRL(annual)}/cota</p>`;
}

function renderSimpleAnalysis() {
  const el = document.getElementById('simpleAnalysis');
  if (!el) return;
  if (!state.positions.length) {
    el.innerHTML = '<div class="empty-state"><strong>Nenhum fundo ainda</strong>Cadastre um fundo para ver os rendimentos.</div>';
    return;
  }
  const rows = [...state.positions].sort((x, y) => x.ticker.localeCompare(y.ticker)).map((p) => {
    const div = p.estDivPerShare || LAST_DIVIDENDS[p.ticker] || 0;
    return { p, div, income: p.qty * div };
  });
  el.innerHTML = rows.map(({ p, div, income }) => `
    <div class="list-item"><div class="row-between">
      <span><span class="ticker-pill">${esc(p.ticker)}</span> <span class="text-muted">${div > 0 ? `${fmtBRL4(div)}/cota • referência ${esc(LAST_DIVIDENDS_LABEL)} • não confirmado` : 'rendimento não disponível'}</span></span>
      <span><strong>${div > 0 ? fmtBRL(income) : '—'}</strong></span>
    </div></div>`).join('');
}

function renderAnalyses() {
  const listEl = document.getElementById('analysisList');
  if (state.analyses.length === 0) {
    listEl.innerHTML = '<div class="card empty-state"><strong>Nenhuma análise cadastrada</strong>Preencha o formulário acima para avaliar um fundo de forma estruturada.</div>';
    return;
  }
  listEl.innerHTML = state.analyses
    .sort((a, b) => b.totalScore - a.totalScore)
    .map((a) => {
      const badgeCls = a.safety === 'Aprovado' ? 'badge-ok' : (a.safety === 'Alerta' ? 'badge-warn' : 'badge-danger');
      return `<div class="card">
        <div class="row-between">
          <div>
            <span class="ticker-pill">${esc(a.ticker)}</span>
            <span class="badge badge-neutral">${a.sector}</span>
            <span class="badge ${badgeCls}">${a.safety}</span>
          </div>
          
        </div>
        <div class="text-muted" style="margin-top:4px;">
          Classificação: <strong>${a.label}</strong> • P/VP: ${a.pvp || '—'} • DY: ${a.dy ? a.dy + '%' : '—'} • Fonte: ${a.source || 'Manual'}
        </div>
        ${a.notes ? `<p style="margin:8px 0 6px; font-size:13.5px;">${esc(a.notes)}</p>` : ''}
        <button class="btn btn-sm btn-danger" data-action="delete-analysis" data-id="${esc(a.id)}">Excluir</button>
      </div>`;
    }).join('');
}

async function deleteAnalysis(id) {
  await dbDelete('analyses', id);
  await loadState();
  renderAll();
  toast('Análise removida.');
}

function renderStrategy() {
  const t = getPortfolioTotals();
  const compEl = document.getElementById('allocationComparison');
  compEl.innerHTML = Object.entries(state.targets).map(([sec, target]) => {
    const val = t.bySector[sec] || 0;
    const curPct = t.totalMarket > 0 ? (val / t.totalMarket) * 100 : 0;
    const diff = curPct - target;
    const badge = diff > 5
      ? `<span class="badge badge-warn">+${fmtPct(diff)}</span>`
      : (diff < -5 ? `<span class="badge badge-ok">${fmtPct(diff)}</span>` : '<span class="badge badge-neutral">Equilibrado</span>');
    return `<div class="list-item">
      <div class="row-between"><strong>${sec}</strong><span>${fmtPct(curPct)} / meta ${fmtPct(target)} ${badge}</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, curPct)}%"></div></div>
    </div>`;
  }).join('');

  const tf = document.getElementById('targetsForm');
  tf.innerHTML = Object.entries(state.targets).map(([sec, val]) => `
    <div class="field">
      <label>${sec} (%)</label>
      <input type="number" step="1" min="0" max="100" data-target-sec="${sec}" value="${val}" />
    </div>`).join('') +
    `<div style="grid-column: 1 / -1;"><button type="submit" class="btn btn-primary btn-block">Salvar metas</button></div>`;
}

function renderMacro() {
  const listEl = document.getElementById('macroList');
  if (state.macro.length === 0) {
    listEl.innerHTML = '<div class="card empty-state"><strong>Nenhum indicador registrado</strong>Adicione Selic, IPCA e outros dados com fonte e data.</div>';
    return;
  }
  listEl.innerHTML = [...state.macro]
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .map((m) => `<div class="card">
      <div class="row-between">
        <strong>${esc(m.name)}</strong>
        <span class="badge badge-gold">${m.value}</span>
      </div>
      <div class="text-muted" style="margin-top:4px;">Fonte: ${m.source} • Ref.: ${fmtDateBR(m.date)}</div>
      ${m.note ? `<p style="margin:6px 0 6px; font-size:13.5px;">${m.note}</p>` : ''}
      <button class="btn btn-sm btn-danger" data-action="delete-macro" data-id="${esc(m.id)}">Remover</button>
    </div>`).join('');
}

async function deleteMacro(id) {
  await dbDelete('macro', id);
  await loadState();
  renderAll();
  toast('Indicador removido.');
}

/* ---------- Backup e Restauração JSON ---------- */
async function exportBackup() {
  if (typeof demoMode !== 'undefined' && demoMode) { toast('Saia da demonstração para exportar o backup real.'); return; }
  const payload = {
    app: 'Celeiro FIIs',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      positions: state.positions,
      dividends: state.dividends,
      transactions: state.transactions,
      analyses: state.analyses,
      macro: state.macro,
      targets: state.targets,
      extras: {
        reserve: localStorage.getItem('celeiro_reserve'),
        stocks: localStorage.getItem('celeiro_stocks'),
        stocksDate: localStorage.getItem('celeiro_stocks_date'),
        incomeGoal: localStorage.getItem('celeiro_income_goal'),
        incomeGoalName: localStorage.getItem('celeiro_income_goal_name')
      }
    }
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `celeiro-fiis-backup-${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  localStorage.setItem('celeiro_last_backup', new Date().toISOString());
  toast('Backup JSON exportado!');
}

function validateBackup(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (obj.app !== 'Celeiro FIIs' || !obj.data) return false;
  const reqArrays = ['positions', 'dividends', 'transactions', 'analyses', 'macro'];
  if (!reqArrays.every((k) => Array.isArray(obj.data[k]))) return false;
  const itemOk = (x) => x && typeof x === 'object' && !Array.isArray(x) && typeof x.id === 'string' && x.id.length > 0;
  if (!reqArrays.every((k) => obj.data[k].every(itemOk))) return false;
  if (obj.data.extras !== undefined && (typeof obj.data.extras !== 'object' || obj.data.extras === null)) return false;
  return true;
}

async function importBackup() {
  const input = document.getElementById('importFile');
  if (!input.files || !input.files[0]) {
    toast('Selecione um arquivo JSON primeiro.');
    return;
  }
  try {
    const text = await input.files[0].text();
    const parsed = JSON.parse(text);
    if (!validateBackup(parsed)) {
      alert('Arquivo inválido: não corresponde ao formato de backup do Celeiro FIIs.');
      return;
    }
    const ok = confirm(
      `Backup válido (versão ${parsed.schemaVersion || '?'}).\n` +
      `Posições: ${parsed.data.positions.length}\n` +
      `Proventos: ${parsed.data.dividends.length}\n` +
      `Movimentações: ${parsed.data.transactions.length}\n\n` +
      `Substituir todos os dados atuais neste aparelho?`
    );
    if (!ok) return;

    const snapshot = JSON.parse(JSON.stringify({ positions: state.positions, dividends: state.dividends, transactions: state.transactions, analyses: state.analyses, macro: state.macro, targets: state.targets }));
    try {
      for (const s of ['positions', 'dividends', 'transactions', 'analyses', 'macro']) {
        await dbClear(s);
        for (const item of parsed.data[s]) await dbPut(s, item);
      }
      if (parsed.data.targets) await dbPut('settings', { id: 'targets', value: parsed.data.targets });
      const ex = parsed.data.extras;
      if (ex) {
        const map = { reserve: 'celeiro_reserve', stocks: 'celeiro_stocks', stocksDate: 'celeiro_stocks_date', incomeGoal: 'celeiro_income_goal', incomeGoalName: 'celeiro_income_goal_name' };
        for (const [k, key] of Object.entries(map)) {
          if (ex[k] === null || ex[k] === undefined) localStorage.removeItem(key);
          else localStorage.setItem(key, String(ex[k]));
        }
      }
    } catch (e) {
      for (const s of ['positions', 'dividends', 'transactions', 'analyses', 'macro']) {
        await dbClear(s);
        for (const item of snapshot[s]) await dbPut(s, item);
      }
      if (snapshot.targets) await dbPut('settings', { id: 'targets', value: snapshot.targets });
      alert('A restauração falhou no meio e nada foi perdido: seus dados anteriores foram mantidos.');
      return;
    }
    await loadState();
    renderAll();
    input.value = '';
    toast('Backup restaurado com sucesso!');
  } catch (err) {
    alert('Erro ao ler o arquivo JSON: ' + err.message);
  }
}

let demoMode = false;
async function loadDemoData() {
  if (!confirm('Carregar dados de DEMONSTRAÇÃO claramente identificados para testar o app?')) return;
  const d = todayISO();
  demoMode = true;
  state.positions = [
    { id: 'demo_xpml', ticker: 'XPML11', name: 'XP Malls (DEMO)', sector: 'Shoppings', qty: 200, avgPrice: 100, marketPrice: 95, estDivPerShare: 0.92, marcoZeroDate: d, isDemo: true },
    { id: 'demo_hglg', ticker: 'HGLG11', name: 'CSHG Logística (DEMO)', sector: 'Logística', qty: 100, avgPrice: 158, marketPrice: 162, estDivPerShare: 1.10, marcoZeroDate: d, isDemo: true },
    { id: 'demo_kncr', ticker: 'KNCR11', name: 'Kinea Rendimentos (DEMO)', sector: 'Papel/CRI', qty: 150, avgPrice: 102, marketPrice: 103.5, estDivPerShare: 1.05, marcoZeroDate: d, isDemo: true }
  ];
  state.dividends = [
    { id: 'demo_div1', positionId: 'demo_xpml', ticker: 'XPML11', totalReceived: 184, qtySnapshot: 200, valuePerShare: 0.92, date: d, createdAt: new Date().toISOString() },
    { id: 'demo_div2', positionId: 'demo_kncr', ticker: 'KNCR11', totalReceived: 157.5, qtySnapshot: 150, valuePerShare: 1.05, date: d, createdAt: new Date().toISOString() }
  ];
  state.transactions = [];
  state.analyses = [{ id: 'demo_an1', ticker: 'HGLG11', sector: 'Logística', pvp: 1.01, dy: 8.2, totalScore: 84, label: 'Muito bom', safety: 'Aprovado', source: 'Demo', notes: 'Exemplo de demonstração.' }];
  renderAll();
  toast('Demonstração ativa (banco separado). Nada aqui entra na sua carteira nem no backup.');
}

async function exitDemo() {
  demoMode = false;
  localStorage.removeItem('celeiro_demo');
  await loadState();
  renderAll();
  toast('Demonstração encerrada. Sua carteira real não foi alterada.');
}

async function clearAllData() {
  if (confirm('Antes de apagar: quer exportar um backup agora? OK = exportar e parar aqui. Cancelar = continuar para a confirmação de apagar.')) { await exportBackup(); return; }
  if (!confirm('Apagar TODOS os dados locais do Celeiro FIIs (carteira, proventos, reserva, meta e ajustes)? Isso não tem volta.')) return;
  for (const s of ['positions', 'dividends', 'transactions', 'analyses', 'macro', 'settings']) {
    await dbClear(s);
  }
  Object.keys(localStorage).filter((k) => k.startsWith('celeiro_')).forEach((k) => localStorage.removeItem(k));
  await loadState();
  renderAll();
  toast('Todos os dados foram removidos.');
}

/* ---------- Bind de Formulários ---------- */
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const id = el.getAttribute('data-id');
  const actions = {
    'quick-dividend': () => quickRegisterDividend(el.getAttribute('data-ticker')),
    'edit-position': () => editPosition(id),
    'delete-position': () => deletePosition(id),
    'delete-dividend': () => deleteDividend(id),
    'undo-tx': () => undoTransaction(id),
    'delete-analysis': () => deleteAnalysis(id),
    'delete-macro': () => deleteMacro(id),
    'set-goal': () => setGoal(Number(el.getAttribute('data-value')), el.getAttribute('data-name'))
  };
  if (actions[el.getAttribute('data-action')]) actions[el.getAttribute('data-action')]();
});

function bindEvents() {
  document.getElementById('posDate').value = todayISO();
  document.getElementById('divDate').value = todayISO();
  document.getElementById('txDate').value = todayISO();
  document.getElementById('mDate').value = todayISO();

  document.getElementById('portfolioForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('posId').value || uid('pos');
    const item = {
      id,
      ticker: document.getElementById('posTicker').value.trim().toUpperCase(),
      name: document.getElementById('posName').value.trim(),
      sector: document.getElementById('posSector').value,
      qty: Number(document.getElementById('posQty').value),
      avgPrice: document.getElementById('posAvgPrice').value === '' ? null : Number(document.getElementById('posAvgPrice').value),
      marketPrice: document.getElementById('posMarketPrice').value === '' ? null : Number(document.getElementById('posMarketPrice').value),
      estDivPerShare: document.getElementById('posEstDiv').value === '' ? null : Number(document.getElementById('posEstDiv').value),
      marcoZeroDate: document.getElementById('posDate').value || todayISO()
    };
    const dup = state.positions.find((p) => p.ticker === item.ticker && p.id !== item.id);
    if (dup) {
      if (confirm(`Você já tem ${item.ticker} na carteira. Quer editar o fundo existente em vez de duplicar?`)) {
        editPosition(dup.id);
      }
      return;
    }
    try {
      const fr = await fetch('./fundos.json', { cache: 'no-store' });
      if (fr.ok) { const fj = await fr.json(); if (fj.fundos && fj.fundos[item.ticker]) item.sector = fj.fundos[item.ticker]; }
    } catch (e) { /* segue com o setor escolhido */ }
    await dbPut('positions', item);
    await loadState();
    resetPortfolioForm();
    autoUpdatePrices();
    renderAll();
    toast(`${item.ticker} salvo na carteira!`);
  });

  ['divPosId', 'divTotal', 'divDate'].forEach((id) => {
    document.getElementById(id).addEventListener('input', updateDividendPreview);
  });

  document.getElementById('dividendForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const posId = document.getElementById('divPosId').value;
    const pos = state.positions.find((p) => p.id === posId);
    if (!pos || pos.qty <= 0) {
      toast('Selecione um fundo com cotas cadastradas.');
      return;
    }
    const totalReceived = Number(document.getElementById('divTotal').value);
    const qtySnapshot = Number(pos.qty);
    const valuePerShare = FinanceEngine.calcDividendPerShare(totalReceived, qtySnapshot);
    const rec = {
      id: uid('div'),
      positionId: pos.id,
      ticker: pos.ticker,
      totalReceived,
      qtySnapshot,
      valuePerShare,
      date: document.getElementById('divDate').value || todayISO(),
      createdAt: new Date().toISOString()
    };
    await dbPut('dividends', rec);
    await loadState();
    document.getElementById('divTotal').value = '';
    renderAll();
    toast(`Provento de ${pos.ticker} registrado (${fmtBRL4(valuePerShare)}/cota).`);
  });

  document.getElementById('filterDivTicker').addEventListener('change', renderDividends);
  document.getElementById('filterDivYear').addEventListener('change', renderDividends);

  document.getElementById('txForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const posId = document.getElementById('txPosId').value;
    const pos = state.positions.find((p) => p.id === posId);
    if (!pos) { toast('Selecione um fundo.'); return; }

    const type = document.getElementById('txType').value;
    const qty = Number(document.getElementById('txQty').value);
    const price = Number(document.getElementById('txPrice').value);
    const fees = Number(document.getElementById('txFees').value || 0);
    const date = document.getElementById('txDate').value || todayISO();

    try {
      let result;
      if (type === 'compra') {
        result = FinanceEngine.calcBuyPM(pos.qty, pos.avgPrice, qty, price, fees);
      } else {
        result = FinanceEngine.calcSell(pos.qty, pos.avgPrice, qty, price, fees);
      }
      const prevQty = pos.qty;
      const prevAvgPrice = (pos.avgPrice === undefined ? null : pos.avgPrice);
      pos.qty = result.qty;
      pos.avgPrice = result.pm;
      await dbPut('positions', pos);
      await dbPut('transactions', {
        id: uid('tx'),
        positionId: pos.id,
        ticker: pos.ticker,
        type, qty, price, fees, date,
        realized: type === 'venda' ? result.realized : null,
        prevQty, prevAvgPrice,
        createdAt: new Date().toISOString()
      });
      await loadState();
      e.target.reset();
      document.getElementById('txDate').value = todayISO();
      renderAll();
      toast(result.pm === null ? `${type === 'compra' ? 'Compra' : 'Venda'} registrada. O preço médio continua não informado — informe quando souber, editando o fundo.` : `${type === 'compra' ? 'Compra' : 'Venda'} de ${pos.ticker} registrada!`);
    } catch (err) {
      alert(err.message);
    }
  });

  document.getElementById('analysisForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const dims = {
      quality: document.getElementById('anQuality').value,
      valuation: document.getElementById('anValuation').value,
      income: document.getElementById('anIncome').value,
      risk: document.getElementById('anRisk').value,
      growth: document.getElementById('anGrowth').value,
      diversification: document.getElementById('anDiv').value
    };
    const score = FinanceEngine.calcAnalysisScore(dims);
    await dbPut('analyses', {
      id: uid('an'),
      ticker: document.getElementById('anTicker').value.trim().toUpperCase(),
      sector: document.getElementById('anSector').value,
      pvp: document.getElementById('anPvp').value,
      dy: document.getElementById('anDy').value,
      ...dims,
      totalScore: score.total,
      label: score.label,
      safety: document.getElementById('anSafety').value,
      source: document.getElementById('anSource').value.trim(),
      notes: document.getElementById('anNotes').value.trim(),
      updatedAt: todayISO()
    });
    await loadState();
    e.target.reset();
    renderAll();
    toast(`Análise salva (${score.total}/100 — ${score.label}).`);
  });

  document.getElementById('simForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = Number(document.getElementById('simAmount').value || 0);
    const sec = document.getElementById('simSector').value;
    const t = getPortfolioTotals();
    const curVal = t.bySector[sec] || 0;
    const curPct = t.totalMarket > 0 ? (curVal / t.totalMarket) * 100 : 0;
    const newTotal = t.totalMarket + amount;
    const newPct = newTotal > 0 ? ((curVal + amount) / newTotal) * 100 : 0;
    const target = state.targets[sec] || 0;
    document.getElementById('simResult').innerHTML = `
      <div class="confirm-box">
        Aportando <strong>${fmtBRL(amount)}</strong> em <strong>${sec}</strong>:<br/>
        Participação vai de <strong>${fmtPct(curPct)}</strong> para <strong>${fmtPct(newPct)}</strong> (meta atual: ${fmtPct(target)}).
      </div>`;
  });

  document.getElementById('targetsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const newTargets = {};
    e.target.querySelectorAll('[data-target-sec]').forEach((inp) => {
      newTargets[inp.getAttribute('data-target-sec')] = Number(inp.value || 0);
    });
    await dbPut('settings', { id: 'targets', value: newTargets });
    await loadState();
    renderAll();
    toast('Metas de alocação atualizadas!');
  });

  document.getElementById('macroForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await dbPut('macro', {
      id: uid('mac'),
      name: document.getElementById('mName').value,
      value: document.getElementById('mValue').value.trim(),
      source: document.getElementById('mSource').value.trim(),
      date: document.getElementById('mDate').value || todayISO(),
      note: document.getElementById('mNote').value.trim()
    });
    await loadState();
    e.target.reset();
    document.getElementById('mDate').value = todayISO();
    renderAll();
    toast('Indicador macro registrado.');
  });
}

const GOAL_LADDER = [
  { value: 50, icon: '🌱', name: 'Semente plantada' },
  { value: 100, icon: '🌾', name: 'Primeira colheita' },
  { value: 500, icon: '🍃', name: 'Respiro no mês' },
  { value: 1000, icon: '🏡', name: 'Renda que ajuda em casa' },
  { value: 3000, icon: '☀️', name: 'Começar a viver' },
  { value: 5000, icon: '🕊️', name: 'Independência financeira' },
  { value: 10000, icon: '🌍', name: 'Liberdade geográfica' }
];

/* Avança sozinho para a próxima meta da escada quando a renda estimada bate a atual.
   Só avança se a meta atual for um degrau da escada (meta personalizada não é trocada).
   Guarda cada conquista com data em celeiro_goals_achieved. */
function advanceGoalIfReached(estIncome) {
  if (typeof demoMode !== 'undefined' && demoMode) return null;
  if (!estIncome || estIncome <= 0) return null;
  let goal = Number(localStorage.getItem('celeiro_income_goal') || 3000);
  let idx = GOAL_LADDER.findIndex((g) => g.value === goal);
  if (idx < 0 || estIncome < goal) return null;
  let achieved = null;
  while (idx < GOAL_LADDER.length - 1 && estIncome >= GOAL_LADDER[idx].value) {
    achieved = GOAL_LADDER[idx];
    idx += 1;
  }
  if (!achieved) return null;
  const next = GOAL_LADDER[idx];
  let list = [];
  try { list = JSON.parse(localStorage.getItem('celeiro_goals_achieved') || '[]'); } catch (e) { list = []; }
  if (!list.some((a) => a.value === achieved.value)) {
    list.push({ value: achieved.value, name: achieved.name, date: todayISO() });
    localStorage.setItem('celeiro_goals_achieved', JSON.stringify(list));
  }
  localStorage.setItem('celeiro_income_goal', String(next.value));
  localStorage.setItem('celeiro_income_goal_name', next.name);
  return { achieved, next };
}


/* ---------- Instalação fácil (PWA) ---------- */
let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  showInstallCard();
});
function isInstalledApp() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}
function showInstallCard() {
  const card = document.getElementById('installCard');
  if (card && !isInstalledApp()) card.style.display = '';
}
async function installApp() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice && choice.outcome === 'accepted') {
      const card = document.getElementById('installCard');
      if (card) card.style.display = 'none';
    }
    deferredInstallPrompt = null;
  } else {
    const help = document.getElementById('installHelp');
    if (help) help.style.display = '';
  }
}
document.addEventListener('DOMContentLoaded', showInstallCard);

/* Máscara de dinheiro: digita 20000 e aparece 20.000,00 */
function maskMoney(el) {
  const digits = el.value.replace(/\D/g, '');
  if (!digits) { el.value = ''; return; }
  const cents = parseInt(digits, 10);
  el.value = (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function parseMoneyBR(v) {
  if (typeof v !== 'string') return Number(v);
  const clean = v.replace(/[^\d,]/g, '').replace(',', '.');
  return Number(clean);
}

function saveReserve() {
  const el = document.getElementById('reserveInput');
  const v = parseMoneyBR(el && el.value);
  if (isNaN(v) || v < 0) { toast('Digite o valor da reserva, ex.: 20000'); return; }
  localStorage.setItem('celeiro_reserve', String(v));
  renderAll();
  toast(v > 0 ? `Reserva de aporte salva: ${fmtBRL(v)} 🧺` : 'Reserva zerada.');
}

function saveStocks() {
  const el = document.getElementById('stocksInput');
  const v = parseMoneyBR(el && el.value);
  if (isNaN(v) || v < 0) { toast('Digite o valor total, ex.: 15000'); return; }
  localStorage.setItem('celeiro_stocks', String(v));
  renderAll();
  localStorage.setItem('celeiro_stocks_date', todayISO());
  toast(v > 0 ? `Outros investimentos salvos: ${fmtBRL(v)} 📈` : 'Valor zerado.');
}

function setGoal(value, name) {
  localStorage.setItem('celeiro_income_goal', String(value));
  localStorage.setItem('celeiro_income_goal_name', name);
  renderAll();
  toast(`Meta: ${name} — ${fmtBRL(value)}/mês 🎯`);
}

function saveIncomeGoal() {
  const el = document.getElementById('incomeGoalInput');
  const v = parseMoneyBR(el && el.value);
  if (!v || v <= 0) { toast('Digite o valor da meta, ex.: 100'); return; }
  localStorage.setItem('celeiro_income_goal', String(v));
  const nameEl = document.getElementById('incomeGoalName');
  const name = nameEl && nameEl.value.trim();
  if (name) localStorage.setItem('celeiro_income_goal_name', name);
  renderAll();
  toast(`Meta salva: ${fmtBRL(v)}/mês 🎯`);
}

/* ---------- Alertas de pagamento (só fundos da carteira) ---------- */
async function enablePaymentAlerts() {
  if (!('Notification' in window)) { toast('Este aparelho não suporta alertas.'); return; }
  const perm = await Notification.requestPermission();
  if (perm === 'granted') {
    localStorage.setItem('celeiro_alerts_on', '1');
    toast('Alertas ativados 🔔 Vou avisar no dia do pagamento.');
    checkPaymentAlerts(true);
  } else {
    toast('Permissão negada. Ative as notificações do Celeiro nas configurações do celular.');
  }
  renderAll();
}

function checkPaymentAlerts() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const today = new Date();
  const stamp = today.toISOString().slice(0, 10);
  state.positions.forEach((p) => {
    const day = PAYMENT_DAYS[p.ticker];
    if (!day || !LAST_DIVIDENDS[p.ticker]) return;
    const diff = day - today.getDate();
    if (diff !== 0 && diff !== 1) return;
    const key = `celeiro_alert_${stamp}_${esc(p.ticker)}`;
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
    const value = fmtBRL(p.qty * LAST_DIVIDENDS[p.ticker]);
    const title = diff === 0 ? `💰 Hoje cai ${value} do ${esc(p.ticker)}` : `🌾 Amanhã cai ${value} do ${esc(p.ticker)}`;
    const body = 'Previsto pelo último provento, se o fundo repetir. Abra o Celeiro FIIs para ver seu calendário.';
    if (navigator.serviceWorker && navigator.serviceWorker.ready) {
      navigator.serviceWorker.ready.then((reg) => reg.showNotification(title, { body, icon: './icon-192.png' })).catch(() => new Notification(title, { body }));
    } else {
      new Notification(title, { body });
    }
  });
}

function togglePrivacy() {
  const on = document.body.classList.toggle('privacy');
  localStorage.setItem('celeiro_privacy', on ? '1' : '0');
  const btn = document.getElementById('btnPrivacy');
  if (btn) btn.textContent = on ? '👁 Mostrar valores' : '👁 Esconder valores';
}

/* ---------- Renda estimada e preços ---------- */
async function applyEstimatedIncome() {
  let applied = 0;
  for (const p of state.positions) {
    const v = LAST_DIVIDENDS[p.ticker];
    if (v !== undefined) {
      p.estDivPerShare = v;
      await dbPut('positions', p);
      applied++;
    }
  }
  await loadState();
  renderAll();
  const t = getPortfolioTotals();
  const st = document.getElementById('updateStatus');
  if (st) st.textContent = applied
    ? `Renda estimada atualizada pelo último provento (${LAST_DIVIDENDS_LABEL}): ${fmtBRL(t.estIncome)}/mês se os fundos repetirem o pagamento.`
    : 'Nenhum fundo da carteira está na lista de proventos conhecidos.';
  toast(applied ? `Renda estimada: ${fmtBRL(t.estIncome)}/mês` : 'Nenhum fundo atualizado.');
}

async function updatePrices() {
  const st = document.getElementById('updateStatus');
  const btn = document.getElementById('btnUpdatePrices');
  if (!state.positions.length) { toast('Carteira vazia.'); return; }
  if (btn) btn.disabled = true;
  let ok = 0;
  const missing = [];
  // 1) Tabela central do Celeiro: automática para todo mundo, sem chave
  try {
    const r = await fetch('./precos.json?t=' + Date.now(), { cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      const precos = (j && j.precos) || {};
      for (const p of state.positions) {
        const info = precos[p.ticker];
        const price = Number(info && typeof info === 'object' ? info.preco : info);
        if (price > 0) { p.marketPrice = price; p.quoteDate = (info && info.em) || j.atualizadoEm || ''; await dbPut('positions', p); ok++; }
        else missing.push(p);
      }
      if (ok) { localStorage.setItem('celeiro_quotes_at', j.atualizadoEm || new Date().toLocaleString('pt-BR')); localStorage.removeItem('celeiro_quotes_stale'); }
      if (ok && st) st.textContent = `Preços atualizados: ${ok} fundo(s)${j.atualizadoEm ? ' • cotações de ' + j.atualizadoEm : ''}.`;
    } else {
      missing.push(...state.positions);
    }
  } catch (e) {
    missing.push(...state.positions);
  }
  if (btn) btn.disabled = false;
  await loadState();
  renderAll();
  if (!ok) localStorage.setItem('celeiro_quotes_stale', '1');
  if (!ok && st) st.textContent = 'Não consegui buscar as cotações agora. Mostrando a última salva (desatualizada). Confira a internet e tente de novo.';
  toast(ok ? `Preços atualizados (${ok})` : 'Falha ao atualizar preços.');
}

/* ---------- Service Worker & Status ---------- */
function registerSW() {
  if ('serviceWorker' in navigator) {
    // Atualização automática: quando uma versão nova assume, recarrega uma vez
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => reg.update())
      .catch(() => {});
  }
  const badge = document.getElementById('offlineStatus');
  const updateOnline = () => {
    badge.textContent = navigator.onLine ? 'Local-First' : 'Modo Offline';
  };
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  updateOnline();
}

/* Preços automáticos ao abrir: uma vez por dia, sem a pessoa apertar nada */
async function autoUpdatePrices() {
  try {
    if (!state.positions.length) return;
    const r = await fetch('./precos.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const j = await r.json();
    const precos = (j && j.precos) || {};
    let ok = 0;
    for (const p of state.positions) {
      const info = precos[p.ticker];
      const price = Number(info && typeof info === 'object' ? info.preco : info);
      const em = (info && info.em) || j.atualizadoEm || '';
      if (price > 0 && (price !== p.marketPrice || em !== p.quoteDate)) { p.marketPrice = price; p.quoteDate = em; await dbPut('positions', p); ok++; }
    }
    
    if (j.atualizadoEm) { localStorage.setItem('celeiro_quotes_at', j.atualizadoEm); localStorage.removeItem('celeiro_quotes_stale'); }
    if (ok) {
      await loadState();
      renderAll();
      const st = document.getElementById('updateStatus');
      if (st) st.textContent = `Preços atualizados automaticamente${j.atualizadoEm ? ' • cotações de ' + j.atualizadoEm : ''}.`;
    }
  } catch (e) { /* sem internet: segue com os preços guardados */ }
}

const B3_HOLIDAYS = ['2026-01-01','2026-02-16','2026-02-17','2026-04-03','2026-04-21','2026-05-01','2026-06-04','2026-09-07','2026-10-12','2026-11-02','2026-11-20','2026-12-25','2027-01-01','2027-02-08','2027-02-09','2027-03-26','2027-04-21','2027-05-01','2027-05-27','2027-09-07','2027-10-12','2027-11-02','2027-11-15','2027-11-20','2027-12-25'];
function lastTradingDayISO() {
  const d = new Date(todayISO() + 'T12:00:00');
  // pregão de hoje só conta depois das 18h de Brasília
  const hourBR = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(new Date()));
  if (hourBR < 18) d.setDate(d.getDate() - 1);
  while ([0, 6].includes(d.getDay()) || B3_HOLIDAYS.includes(d.toISOString().slice(0, 10))) d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}
function quoteIsStale(p) {
  if (!p.quoteDate) return false;
  const m = String(p.quoteDate).match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (!m) return false;
  const q = `${m[3]}-${m[2]}-${m[1]}`;
  return q < lastTradingDayISO();
}
function proventosVencidos() {
  const meses = { jan:0, fev:1, mar:2, abr:3, mai:4, jun:5, jul:6, ago:7, set:8, out:9, nov:10, dez:11 };
  const m = String(LAST_DIVIDENDS_LABEL).match(/^([a-z]{3})\/(\d{4})$/);
  if (!m) return false;
  const ref = Number(m[2]) * 12 + meses[m[1]];
  const now = todayISO();
  const cur = Number(now.slice(0, 4)) * 12 + Number(now.slice(5, 7)) - 1;
  return cur - ref > 1;
}
function loadSavedDividends() {
  try {
    const saved = JSON.parse(localStorage.getItem('celeiro_proventos') || 'null');
    if (!saved) return;
    Object.entries(saved.proventos || {}).forEach(([ticker, info]) => {
      if (info && Number(info.valor) > 0) LAST_DIVIDENDS[ticker] = Number(info.valor);
      if (info && Number(info.dia) > 0) PAYMENT_DAYS[ticker] = Number(info.dia);
    });
    if (saved.referencia) LAST_DIVIDENDS_LABEL = saved.referencia;
  } catch (e) { /* segue com a tabela do código */ }
}

/* Registrar provento com confirmação */
async function quickRegisterDividend(ticker) {
  const p = state.positions.find((x) => x.ticker === ticker);
  if (!p || !LAST_DIVIDENDS[ticker]) return;
  const sugerido = (Math.round(p.qty * LAST_DIVIDENDS[ticker] * 100) / 100).toFixed(2).replace('.', ',');
  const valorTxt = prompt(`Confirmar provento do ${ticker}\nValor recebido (R$):`, sugerido);
  if (valorTxt === null) { toast('Nada foi registrado.'); return; }
  const valor = parseMoneyBR(valorTxt);
  if (!(valor > 0)) { toast('Valor inválido. Nada foi registrado.'); return; }
  const dataTxt = prompt('Data em que o dinheiro caiu (AAAA-MM-DD):', todayISO());
  if (dataTxt === null) { toast('Nada foi registrado.'); return; }
  if (!confirm(`Você tinha as ${p.qty} cotas do ${ticker} na data-com (antes do pagamento)?\nOK = sim, tinha. Cancelar = não tinha / não sei.`)) {
    toast('Sem confirmar as cotas na data-com, nada foi registrado.');
    return;
  }
  const rec = {
    id: 'div_' + Date.now(), positionId: p.id, ticker,
    totalReceived: Math.round(valor * 100) / 100,
    qtySnapshot: p.qty, valuePerShare: Math.round((valor / p.qty) * 10000) / 10000,
    date: dataTxt || todayISO(), createdAt: new Date().toISOString()
  };
  await dbPut('dividends', rec);
  await loadState();
  renderAll();
  toast(`Provento do ${ticker} registrado! 💰`);
}

/* Proventos: tabela central de referência (não automática), salva no aparelho */
async function autoUpdateDividends() {
  try {
    const r = await fetch('./proventos.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const j = await r.json();
    const prov = (j && j.proventos) || {};
    Object.entries(prov).forEach(([ticker, info]) => {
      if (info && Number(info.valor) > 0) LAST_DIVIDENDS[ticker] = Number(info.valor);
      if (info && Number(info.dia) > 0) PAYMENT_DAYS[ticker] = Number(info.dia);
    });
    if (j && j.referencia) LAST_DIVIDENDS_LABEL = j.referencia;
    try { localStorage.setItem('celeiro_proventos', JSON.stringify(j)); } catch (e) {}
    let changed = 0;
    for (const p of state.positions) {
      if (LAST_DIVIDENDS[p.ticker] && p.estDivPerShare !== LAST_DIVIDENDS[p.ticker]) {
        p.estDivPerShare = LAST_DIVIDENDS[p.ticker];
        await dbPut('positions', p);
        changed++;
      }
    }
    if (changed) { await loadState(); renderAll(); }
  } catch (e) { /* sem internet: segue com a tabela guardada */ }
}

/* Contador anônimo de uso: só conta aberturas, sem nome, sem carteira, sem valores.
   Serve para a dona saber se o Celeiro está crescendo. Transparente na tela Sobre. */
async function pingAnonymousCounter() {
  try {
    const today = todayISO();
    const base = 'https://abacus.jasoncameron.dev/hit/celeiro-fiis-gustavo-2026';
    if (!localStorage.getItem('celeiro_first_open')) {
      localStorage.setItem('celeiro_first_open', today);
      fetch(base + '/instalacoes').catch(() => {});
    }
    if (localStorage.getItem('celeiro_last_ping') !== today) {
      localStorage.setItem('celeiro_last_ping', today);
      fetch(base + '/aberturas-' + today).catch(() => {});
      fetch(base + '/aberturas-total').catch(() => {});
    }
  } catch (e) { /* contador nunca atrapalha o aplicativo */ }
}

/* ---------- Inicialização ---------- */
document.addEventListener('DOMContentLoaded', async () => {
  registerSW();
  await openDB();
  await loadState();
  bindEvents();
  renderAll();
  checkPaymentAlerts();
  if (localStorage.getItem('celeiro_privacy') === '1') { document.body.classList.add('privacy'); const b = document.getElementById('btnPrivacy'); if (b) b.textContent = '👁 Mostrar valores'; }
  loadSavedDividends();
  renderAll();
  autoUpdatePrices();
  autoUpdateDividends();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { autoUpdatePrices(); }
  });
  pingAnonymousCounter();
});
