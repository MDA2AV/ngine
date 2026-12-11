// The results page. Opened with the view key, it shows the boards the
// stations sent -- newest first, filtered, a page at a time -- and each new one
// the moment it arrives, over server-sent events. Nothing here asks the site
// on a timer: the list loads when the page opens or the filters change, and
// the stream says when there is something new.
//
// Every address is relative, so the page works at the site's root and below
// a feature's preview alike.

const $ = (selector) => document.querySelector(selector);

const rows = $('#rows');
const live = $('#live');
const detail = $('#detail');

const state = {
  product: '',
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
async function call(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : {}
  });

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try { message = (await response.json()).message ?? message; } catch { }
    throw Object.assign(new Error(message), { status: response.status });
  }

  return response.status === 204 ? null : response.json();
}

const closed = (error) => error.status === 401 || error.status === 403;

const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const when = (iso) => iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'medium' }) : '';

function ago(iso) {
  const seconds = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}

function show(view) {
  $('#lock').hidden = view !== 'lock';
  $('#problem').hidden = view !== 'problem';
  $('#dashboard').hidden = view !== 'dashboard';
}

function fail(error) {
  stop();
  if (closed(error)) {
    show('lock');
    $('#key').focus();
  } else {
    $('#problem-text').textContent = error.message;
    show('problem');
  }
}

async function open() {
  try {
    await Promise.all([summary(), list()]);
    show('dashboard');
    listen();
  } catch (error) {
    fail(error);
  }
}

// --- per product, and what fails ---------------------------------------

async function summary() {
  const data = await call(`api/summary?simulated=${state.simulated}`);

  $('#tiles').innerHTML = data.products.map((p) => {
    const rate = p.boards ? 100 * p.passed / p.boards : 0;
    const shown = Number.isInteger(rate) ? rate : rate.toFixed(1);
    return `
      <button type="button" class="tile ${state.product === p.product ? 'selected' : ''}" data-product="${escape(p.product)}">
        <span class="name"><span>${escape(p.product)}</span><span class="badge info">${p.today} today</span></span>
        <span class="rate">${shown}%</span>
        <span class="meter"><span style="width:${rate}%"></span></span>
        <span class="meta"><span>${p.passed} of ${p.boards} passed</span><span>${ago(p.last)}</span></span>
      </button>`;
  }).join('') || '<p class="none">No boards yet.</p>';

  const select = $('#product');
  select.innerHTML = '<option value="">All products</option>' +
    data.products.map((p) => `<option value="${escape(p.product)}">${escape(p.product)}</option>`).join('');
  select.value = state.product;

  const failures = data.failures.filter((f) => !state.product || f.product === state.product).slice(0, 10);
  const most = Math.max(1, ...failures.map((f) => f.boards));

  $('#failures').innerHTML = failures.map((f) => `
    <li>
      <span><span class="mono">${escape(f.test)}</span> <span class="dim small">${escape(f.product)}</span></span>
      <span class="mono">${f.boards}</span>
      <span class="line"><span style="width:${100 * f.boards / most}%"></span></span>
    </li>`).join('');
  $('#no-failures').hidden = failures.length > 0;
}

// --- the boards ----------------------------------------------------------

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
  const none = '<span class="dim">&mdash;</span>';
  return `
    <tr data-id="${escape(b.id)}" class="${fresh ? 'fresh' : ''}">
      <td class="num">${escape(when(b.tested))}</td>
      <td>${escape(b.product)}${b.simulated ? ' <span class="badge sim">sim</span>' : ''}</td>
      <td class="num">${b.uut + 1}</td>
      <td class="mono">${b.serial ? escape(b.serial) : none}</td>
      <td><span class="badge ${b.passed ? 'pass' : 'fail'}">${b.passed ? 'Pass' : 'Fail'}</span></td>
      <td class="mono">${b.failed ? escape(b.failed) : none}</td>
      <td>${b.station ? escape(b.station) : none}</td>
      <td class="num">${b.points}</td>
    </tr>`;
}

async function list(more = false) {
  const page = await call(`api/units/?${query(more ? state.next : null)}`);

  if (!more) {
    state.shown.clear();
  }

  const html = page.boards.map((b) => row(b)).join('');

  if (more) {
    rows.insertAdjacentHTML('beforeend', html);
  } else {
    rows.innerHTML = html;
  }

  state.next = page.next;
  $('#more').hidden = !page.next;
  $('#empty').hidden = rows.children.length > 0;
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

// --- live ------------------------------------------------------------------

let settle;

function listen() {
  if (state.stream) return;

  const stream = new EventSource('api/events');
  state.stream = stream;

  stream.addEventListener('open', () => {
    status(true);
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
      $('#empty').hidden = true;
    }

    // the tiles follow once a fixture's boards have all arrived
    clearTimeout(settle);
    settle = setTimeout(() => summary().catch(fail), 800);
  });

  stream.addEventListener('error', () => {
    status(false);
    state.behind = true;

    if (stream.readyState === EventSource.CLOSED) {
      // refused rather than dropped: the view key changed, or the site was
      // being redeployed. Ask once more what the answer is now.
      state.stream = null;
      setTimeout(open, 3000);
    }
  });
}

function stop() {
  state.stream?.close();
  state.stream = null;
}

function status(on) {
  live.classList.toggle('on', on);
  live.textContent = on ? 'Live' : 'Reconnecting…';
}

// --- one board -----------------------------------------------------------

async function showBoard(id) {
  const data = await call(`api/units/${encodeURIComponent(id)}`);
  const b = data.board;

  $('#detail-title').innerHTML =
    `${escape(b.product)} &middot; unit ${b.uut + 1} <span class="badge ${b.passed ? 'pass' : 'fail'}">${b.passed ? 'Pass' : 'Fail'}</span>`;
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

function drawPoints() {
  const only = $('#only-failed').checked;
  const badge = (result) => result === 'PASS' ? 'pass' : result === 'FAIL' ? 'fail' : 'info';

  $('#points tbody').innerHTML = state.points
    .filter((p) => !only || p.result === 'FAIL')
    .map((p) => `
      <tr class="${p.result === 'FAIL' ? 'failed' : ''}">
        <td class="mono">${escape(p.name)}</td>
        <td class="num">${escape(p.measured)}</td>
        <td class="num">${escape(p.low)}</td>
        <td class="num">${escape(p.high)}</td>
        <td><span class="badge ${badge(p.result)}">${escape(p.result)}</span></td>
      </tr>`).join('') || '<tr><td colspan="5" class="dim">No failed points.</td></tr>';
}

// --- wiring ----------------------------------------------------------------

function refresh() {
  Promise.all([summary(), list()]).catch(fail);
}

$('#unlock').addEventListener('submit', async (event) => {
  event.preventDefault();
  const error = $('#lock-error');
  error.textContent = '';

  try {
    await call('view', { method: 'POST', body: JSON.stringify({ key: $('#key').value }) });
    $('#key').value = '';
    await open();
  } catch (e) {
    error.textContent = e.message;
  }
});

$('#leave').addEventListener('click', async () => {
  stop();
  await call('leave', { method: 'POST' }).catch(() => { });
  rows.innerHTML = '';
  show('lock');
});

$('#retry').addEventListener('click', open);

$('#simulated').addEventListener('change', (event) => {
  state.simulated = event.target.checked;
  refresh();
});

$('#product').addEventListener('change', (event) => {
  state.product = event.target.value;
  refresh();
});

$('#tiles').addEventListener('click', (event) => {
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

rows.addEventListener('click', (event) => {
  const tr = event.target.closest('tr[data-id]');
  if (tr) showBoard(tr.dataset.id).catch(fail);
});

$('#only-failed').addEventListener('change', drawPoints);
$('#detail-close').addEventListener('click', () => detail.close());

open();
