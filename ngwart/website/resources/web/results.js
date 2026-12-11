// The results page: the boards the stations sent -- newest first, filtered, a
// page at a time -- and each new one the moment it arrives, over server-sent
// events. Nothing here asks the site on a timer: the list loads when the page
// opens or the filters change, and the stream says when there is something new.
//
// Every address is relative, so the page works at the site's root and below
// a feature's preview alike.

import { escape, ago } from './site.js';

const $ = (selector) => document.querySelector(selector);

const rows = $('#rows');
const live = $('#live');
const detail = $('#detail');
const tip = $('#tip');

const state = {
  product: new URLSearchParams(location.search).get('product') || '',
  result: '',
  search: '',
  simulated: false,
  next: null,        // where the next page starts; null at the end
  stream: null,
  behind: false,     // the stream dropped: load what was missed once it is back
  shown: new Set(),  // ids in the table, so a board is never listed twice
  points: []         // the board in the detail view
};

/** Calls the site; throws with the message and the status it answered with. */
async function call(path) {
  const response = await fetch(path);
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try { message = (await response.json()).message ?? message; } catch { }
    throw Object.assign(new Error(message), { status: response.status });
  }
  return response.json();
}

const when = (iso) => iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : '';
const percent = (n) => (Number.isInteger(n) ? n : n.toFixed(1)) + '%';
const status = (passed) => `<span class="status ${passed ? 'pass' : 'fail'}">${passed ? 'Pass' : 'Fail'}</span>`;

function fail(error) {
  stop();
  $('#problem-text').textContent = error.message;
  $('#problem').hidden = false;
  $('#dashboard').hidden = true;
}

async function open() {
  try {
    await Promise.all([summary(), list()]);
    $('#problem').hidden = true;
    $('#dashboard').hidden = false;
    listen();
  } catch (error) {
    fail(error);
  }
}

function remember() {
  const url = new URL(location.href);
  if (state.product) url.searchParams.set('product', state.product); else url.searchParams.delete('product');
  history.replaceState(null, '', url);
}

// --- the figures at the top --------------------------------------------------

async function summary() {
  const data = await call(`api/summary?simulated=${state.simulated}`);
  const products = data.products;

  const today = products.reduce((n, p) => n + p.today, 0);
  const kept = products.reduce((n, p) => n + p.boards, 0);
  const last = products.map((p) => p.last).sort().at(-1);

  $('#kpis').innerHTML = `
    <div class="panel hero-figure">
      <span class="label">Boards today</span>
      <span class="value">${today.toLocaleString()}</span>
      <span class="sub">${kept.toLocaleString()} kept${last ? ` &middot; last ${ago(last)}` : ''}</span>
    </div>` + products.map((p) => {
    const rate = p.boards ? 100 * p.passed / p.boards : 0;
    return `
      <button type="button" class="panel tile ${state.product === p.product ? 'selected' : ''}" data-product="${escape(p.product)}"
              aria-pressed="${state.product === p.product}">
        <span class="row"><span class="name">${escape(p.product)}</span><span class="small muted">${ago(p.last)}</span></span>
        <span class="value">${percent(rate)}</span>
        <span class="meter" aria-hidden="true"><span style="width:${rate}%"></span></span>
        <span class="sub"><span>${p.passed.toLocaleString()} of ${p.boards.toLocaleString()} passed</span><span>${p.today} today</span></span>
      </button>`;
  }).join('');

  const select = $('#product');
  const names = products.map((p) => p.product);
  if (state.product && !names.includes(state.product)) names.push(state.product);
  select.innerHTML = '<option value="">All products</option>' +
    names.map((n) => `<option value="${escape(n)}">${escape(n)}</option>`).join('');
  select.value = state.product;

  const failures = data.failures.filter((f) => !state.product || f.product === state.product).slice(0, 8);
  const most = Math.max(1, ...failures.map((f) => f.boards));
  $('#failures').innerHTML = failures.map((f) => `
    <li data-tip="${escape(f.test)}|${escape(f.product)}|${f.boards}">
      <span class="row"><span class="mono">${escape(f.test)}</span><span class="muted small">${escape(f.product)}</span></span>
      <span class="track"><span class="fill" style="width:calc(${(100 * f.boards / most).toFixed(1)}% - 2.5rem)"></span><span class="small num">${f.boards}</span></span>
    </li>`).join('');
  $('#no-failures').hidden = failures.length > 0;
}

// --- the boards ----------------------------------------------------------------

function query(before) {
  const q = new URLSearchParams();
  if (state.product) q.set('product', state.product);
  if (state.result) q.set('result', state.result);
  if (state.search) q.set('search', state.search);
  if (state.simulated) q.set('simulated', 'true');
  if (before) q.set('before', before);
  return q.toString();
}

function row(b, fresh = false) {
  state.shown.add(b.id);
  const none = '<span class="muted">&mdash;</span>';
  return `
    <tr data-id="${escape(b.id)}" class="${fresh ? 'fresh' : ''}" tabindex="0">
      <td class="num">${escape(when(b.tested))}</td>
      <td><b>${escape(b.product)}</b>${b.simulated ? ' <span class="tag">sim</span>' : ''}</td>
      <td class="num">${b.uut + 1}</td>
      <td class="mono">${b.serial ? escape(b.serial) : none}</td>
      <td>${status(b.passed)}</td>
      <td class="mono">${b.failed ? escape(b.failed) : none}</td>
      <td class="dim">${b.station ? escape(b.station) : none}</td>
      <td class="num" style="text-align:right">${b.points}</td>
    </tr>`;
}

function empty() {
  const none = rows.children.length === 0;
  const filtered = state.product || state.result || state.search;
  $('#empty').hidden = !none;
  rows.closest('table').hidden = none;
  $('#empty-title').textContent = filtered ? 'No boards match' : 'No boards yet';
  $('#empty-text').textContent = filtered
    ? 'Nothing kept matches this product, result or search. Clear a filter to see more.'
    : 'Every station sends its boards here as it saves them. They appear the moment one arrives — this page updates by itself.';
}

async function list(more = false) {
  const page = await call(`api/units/?${query(more ? state.next : null)}`);
  if (!more) state.shown.clear();

  const html = page.boards.map((b) => row(b)).join('');
  if (more) rows.insertAdjacentHTML('beforeend', html); else rows.innerHTML = html;

  state.next = page.next;
  $('#more').hidden = !page.next;
  empty();
}

/** Whether a board from the stream belongs in the list as it is filtered now. */
function matches(b) {
  if (b.simulated && !state.simulated) return false;
  if (state.product && b.product !== state.product) return false;
  if (state.result === 'pass' && !b.passed) return false;
  if (state.result === 'fail' && b.passed) return false;
  if (state.search) {
    const term = state.search.toLowerCase();
    return [b.serial, b.failed, b.station].some((v) => (v ?? '').toLowerCase().includes(term));
  }
  return true;
}

// --- live ------------------------------------------------------------------------

let settle;

function listen() {
  if (state.stream) return;

  const stream = new EventSource('api/events');
  state.stream = stream;

  stream.addEventListener('open', () => {
    signal(true);
    if (state.behind) {
      // back after a drop: whatever came in meanwhile is in the list now
      state.behind = false;
      Promise.all([summary(), list()]).catch(fail);
    }
  });

  stream.addEventListener('board', (event) => {
    const b = JSON.parse(event.data);
    if (matches(b) && !state.shown.has(b.id)) {
      rows.insertAdjacentHTML('afterbegin', row(b, true));
      empty();
    }
    // the figures follow once a fixture's boards have all arrived
    clearTimeout(settle);
    settle = setTimeout(() => summary().catch(fail), 800);
  });

  stream.addEventListener('error', () => {
    signal(false);
    state.behind = true;
    if (stream.readyState === EventSource.CLOSED) {
      // refused rather than dropped -- the site was being redeployed. Load the
      // page's data again in a moment, which opens a new stream.
      state.stream = null;
      setTimeout(open, 3000);
    }
  });
}

function stop() {
  state.stream?.close();
  state.stream = null;
}

function signal(on) {
  live.classList.toggle('on', on);
  live.textContent = on ? 'Live' : 'Reconnecting…';
}

// --- one board -----------------------------------------------------------------

async function showBoard(id) {
  const data = await call(`api/units/${encodeURIComponent(id)}`);
  const b = data.board;

  $('#detail-title').innerHTML = `${escape(b.product)} &middot; unit ${b.uut + 1} ${status(b.passed)}`;
  $('#detail-sub').textContent = b.failed
    ? `First failure: ${b.failed}`
    : `${b.points} points, all within their limits`;

  const facts = [
    ['Serial', b.serial || '—'], ['Tested', when(b.tested)], ['Station', b.station || '—'],
    ['Operator', data.operator || '—'], ['Program', b.program], ['Received', when(b.received)]
  ];
  $('#detail-meta').innerHTML = facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${escape(value)}</dd></div>`).join('');

  state.points = data.points;
  $('#only-failed').checked = !b.passed;
  drawPoints();
  detail.showModal();
}

/** Where a value sits between its limits: a track for the range, a dot for the value. */
function between(p) {
  // plain numbers only: a colour reads "201-219-249-", and its first channel is not the value
  const num = (text) => String(text ?? '').trim() === '' ? NaN : Number(text);
  const value = num(p.measured), low = num(p.low), high = num(p.high);
  if (![value, low, high].every(Number.isFinite) || high <= low) return '<span class="muted">&mdash;</span>';
  const at = (value - low) / (high - low);
  const shown = Math.min(1.04, Math.max(-0.04, at));
  const out = at < 0 || at > 1;
  return `<span class="range${out ? ' out' : ''}" role="img" aria-label="${escape(p.measured)} between ${escape(p.low)} and ${escape(p.high)}">
    <span class="track"></span><span class="dot" style="left:${(shown * 100).toFixed(1)}%"></span></span>`;
}

function drawPoints() {
  const only = $('#only-failed').checked;
  const result = (r) => r === 'PASS' || r === 'FAIL' ? status(r === 'PASS') : `<span class="status other">${escape(r)}</span>`;
  $('#points tbody').innerHTML = state.points
    .filter((p) => !only || p.result === 'FAIL')
    .map((p) => `
      <tr class="${p.result === 'FAIL' ? 'failed' : ''}">
        <td class="mono">${escape(p.name)}</td>
        <td class="num" style="text-align:right">${escape(p.measured)}</td>
        <td>${between(p)}</td>
        <td class="num dim">${escape(p.low)}</td>
        <td class="num dim">${escape(p.high)}</td>
        <td>${result(p.result)}</td>
      </tr>`).join('') || '<tr><td colspan="6" class="dim">No failed points.</td></tr>';
}

// --- wiring ------------------------------------------------------------------------

function refresh() {
  remember();
  Promise.all([summary(), list()]).catch(fail);
}

$('#retry').addEventListener('click', open);

$('#simulated').addEventListener('change', (event) => {
  state.simulated = event.target.checked;
  refresh();
});

$('#product').addEventListener('change', (event) => {
  state.product = event.target.value;
  refresh();
});

$('#kpis').addEventListener('click', (event) => {
  const tile = event.target.closest('.tile');
  if (!tile) return;
  state.product = state.product === tile.dataset.product ? '' : tile.dataset.product;
  refresh();
});

$('.segmented').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  state.result = button.dataset.result;
  for (const b of document.querySelectorAll('.segmented button')) {
    b.setAttribute('aria-pressed', String(b === button));
  }
  list().catch(fail);
});

let typing;
$('#search').addEventListener('input', (event) => {
  clearTimeout(typing);
  typing = setTimeout(() => {
    state.search = event.target.value.trim();
    list().catch(fail);
  }, 250);
});

$('#more-button').addEventListener('click', () => list(true).catch(fail));

const openRow = (event) => {
  const tr = event.target.closest('tr[data-id]');
  if (tr) showBoard(tr.dataset.id).catch(fail);
};
rows.addEventListener('click', openRow);
rows.addEventListener('keydown', (event) => { if (event.key === 'Enter') openRow(event); });

$('#only-failed').addEventListener('change', drawPoints);
$('#detail-close').addEventListener('click', () => detail.close());

// the failure bars carry their numbers; the tooltip only says the same in full
$('#failures').addEventListener('pointerover', (event) => {
  const item = event.target.closest('li[data-tip]');
  if (!item) return;
  const [test, product, boards] = item.dataset.tip.split('|');
  const box = item.getBoundingClientRect();
  tip.innerHTML = `<strong>${escape(boards)} failed board${boards === '1' ? '' : 's'}</strong>${escape(test)} &middot; ${escape(product)}`;
  tip.style.left = `${box.left + box.width / 2}px`;
  tip.style.top = `${box.top}px`;
  tip.hidden = false;
});
$('#failures').addEventListener('pointerout', () => { tip.hidden = true; });

open();
