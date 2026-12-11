// One product's test in detail. Everything here comes from products.json --
// written by tools/website_data.py from the product's own table, values file
// and calibrations -- and the results so far from the site's summary.

import { loadProducts, loadSummary, escape, limit, supplyText, rgb, ago, day } from './site.js';

const $ = (selector) => document.querySelector(selector);

const info = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="M10 9v5M10 6.2v.1"/></svg>';

const products = await loadProducts();
const wanted = (new URLSearchParams(location.search).get('id') || '').toLowerCase();
const product = products.find((p) => p.id === wanted);

if (!product) {
  location.replace('products.html');
  throw new Error(`no product '${wanted}'`);
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const boardsOf = (uuts) => uuts.length === product.boards && product.boards > 1
  ? 'all'
  : uuts.map((u) => u + 1).join(', ');

// --- the head ----------------------------------------------------------------

document.title = `${product.name} - the end-of-line test - ngwart`;
$('#crumb').textContent = product.name;

const camera = product.camera;
$('#head').innerHTML = `
  <div class="title">
    <h1>${escape(product.name)}</h1>
    ${product.status ? `<span class="tag new">${escape(product.status)}</span>` : ''}
  </div>
  <p class="lead">${escape(product.about)}</p>
  ${product.notes.map((n) => `<div class="note">${info}<p>${escape(n)}</p></div>`).join('')}
  <dl class="facts">
    <div><dt>Boards a cycle</dt><dd>${product.boards}</dd></div>
    <div><dt>Points a board</dt><dd>${product.pointsPerBoard}</dd></div>
    <div><dt>Supply</dt><dd>${escape(supplyText(product))}</dd></div>
    <div><dt>Camera</dt><dd>${plural(camera.frames, 'frame')}</dd></div>
    <div><dt>Calibrations</dt><dd>${product.calibrations.length}</dd></div>
  </dl>`;

// --- results so far ----------------------------------------------------------

const summary = await loadSummary();
const mine = summary?.products.find((p) => p.product === product.name);
const resultsLink = `results.html?product=${encodeURIComponent(product.name)}`;

if (!mine) {
  $('#live-body').innerHTML = `
    <div class="panel empty">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>
      <h3>No ${escape(product.name)} boards on this site yet</h3>
      <p>They appear here, and in <a href="${resultsLink}">the results</a>, the moment a station sends one.</p>
    </div>`;
} else {
  const rate = mine.boards ? 100 * mine.passed / mine.boards : 0;
  $('#live-body').innerHTML = `
    <div class="live-strip">
      <div class="panel stat"><span class="label">Boards kept here</span><span class="value">${mine.boards.toLocaleString()}</span><span class="sub">real runs only</span></div>
      <div class="panel stat"><span class="label">Passed</span><span class="value">${rate.toFixed(rate % 1 ? 1 : 0)}%</span>
        <div class="meter" role="img" aria-label="${rate.toFixed(1)}% passed"><span style="width:${rate}%"></span></div>
        <span class="sub">${mine.passed.toLocaleString()} of ${mine.boards.toLocaleString()}</span></div>
      <div class="panel stat"><span class="label">Today</span><span class="value">${mine.today.toLocaleString()}</span><span class="sub">since midnight UTC</span></div>
      <div class="panel stat"><span class="label">Last board</span><span class="value">${ago(mine.last)}</span><span class="sub">${day(mine.last)}</span></div>
    </div>
    <p style="margin-top:1rem"><a class="button" href="${resultsLink}">Every ${escape(product.name)} board in the results</a></p>`;
}

// --- the sequence -----------------------------------------------------------

const TITLES = {
  TOP: 'Start of the cycle', DETECTION: 'Wait for the boards and start', START: 'Test started',
  INITIAL_CONDITIONS: 'A known state', POWER: 'Power path', POWER1: 'Supply on', VALIDATE: 'Verdict',
  SHUTDOWN_ALL: 'Shut down', SAVE: 'Save and send', END: 'End of the board', REMOVE: 'Wait for removal',
  UUT_3_4: 'Boards 3 and 4', EIMAN_1_2: 'Press the buttons, boards 1 and 2'
};

const SAYS = {
  TOP: 'Supply at 0 V and off, relays open, the control board reset, the data store cleared.',
  DETECTION: product.detection.hex
    ? `Asks the control board until start is given. The reply is read as hex: position 1 is bit 0, start is bit 4.`
    : `Asks the control board until start is given; positions 1 to ${product.boards} and start come back as one number.`,
  START: 'Timer, date code, and a folder for this board’s log and pictures.',
  VALIDATE: `A verdict for each board from what it measured${product.expectedPoints ? ` — ${product.expectedPoints} points, or it fails` : ''}.`,
  SHUTDOWN_ALL: 'Supply at 0 V and off, the control board’s outputs reset.',
  SAVE: 'LOG.txt and DATA.txt beside the pictures, then the board goes to this site — three seconds at most.',
  END: 'The timer stops; the log goes quiet for the wait.',
  REMOVE: 'Waits for start to be released, then goes back to the top.'
};

function supplyWords(command) {
  const c = command.toUpperCase();
  const n = (c.match(/-?\d+(\.\d+)?/) || [''])[0];
  if (c.startsWith('VOLT')) return `${n} V`;
  if (c.startsWith('CURR')) return `${n} A limit`;
  if (c.startsWith('OUTP')) return c.includes('ON') ? 'output on' : 'output off';
  return command;
}

$('#steps').innerHTML = product.sequence.map((step) => {
  const facts = [];
  if (step.delay) facts.push(`waits ${step.delay} s`);
  if (step.supply.length) facts.push(`supply: ${step.supply.map(supplyWords).join(', ')}`);
  if (step.relays) facts.push(plural(step.relays, 'relay frame'));
  if (step.captures) facts.push(plural(step.captures, 'frame'));
  for (const e of step.exposures) facts.push(`exposure ${Number(e).toLocaleString()} µs`);
  if (step.measures) facts.push(plural(step.measures, 'reading'));

  const title = step.title && step.title !== step.label ? step.title : (TITLES[step.label] || step.label.replace(/_/g, ' ').toLowerCase());

  return `
    <li>
      <b>${escape(step.label)} <span class="dim">&middot; ${escape(title)}</span></b>
      ${SAYS[step.label] ? `<p>${escape(SAYS[step.label])}</p>` : ''}
      ${facts.length || step.tests.length ? `<div class="meta">
        ${facts.length ? `<ul class="chips">${facts.map((f) => `<li class="chip">${escape(f)}</li>`).join('')}</ul>` : ''}
        ${step.tests.length ? `<p class="tests">Judges <b>${plural(step.tests.length, 'point')}</b> a board: <span class="mono small">${escape(compact(step.tests))}</span></p>` : ''}
      </div>` : ''}
    </li>`;
}).join('');

/** "COLOR_A–F, INTENSITY_A–F, CURRON1": runs of A, B, C or 01, 02, 03 as ranges. */
function compact(tests) {
  const following = (s) => /^\d+$/.test(s) ? String(Number(s) + 1).padStart(s.length, '0')
    : /^[A-Z]$/.test(s) ? String.fromCharCode(s.charCodeAt(0) + 1) : null;
  const groups = new Map();
  const loose = [];
  for (const test of tests) {
    const at = test.lastIndexOf('_');
    if (at < 0) { loose.push(test); continue; }
    const prefix = test.slice(0, at);
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix).push(test.slice(at + 1));
  }
  const out = [...loose];
  for (const [prefix, suffixes] of groups) {
    const runs = [];
    for (const s of suffixes.sort()) {
      const last = runs.at(-1);
      if (last && following(last.end) === s) last.end = s; else runs.push({ start: s, end: s });
    }
    out.push(runs.map((r) => r.start === r.end ? `${prefix}_${r.start}` : `${prefix}_${r.start}–${r.end}`).join(', '));
  }
  return out.join(', ');
}

// --- power and detection ---------------------------------------------------

const boardList = (uuts) => !uuts.length ? '—'
  : uuts.length === 1 ? `board ${uuts[0] + 1}` : `boards ${uuts.map((u) => u + 1).join(', ')}`;
const supplyRows = product.supply.map((s) => `
  <tr><td class="mono">${s.channel}</td><td class="num">${s.volts} V</td><td class="num">${s.amps} A</td>
      <td>${boardList(s.uuts)}</td></tr>`).join('');

const byBoard = new Map();
for (const p of product.power) {
  if (!byBoard.has(p.board)) byBoard.set(p.board, {});
  byBoard.get(p.board)[p.pole] = p;
}
// one relay board for them all is said once, in the caption, not in every cell
const relayBoards = [...new Set(product.power.map((p) => p.relayBoard))];
const relay = (p) => !p ? '—' : relayBoards.length === 1 ? `<span class="mono">${p.relay}</span>`
  : `<span class="mono">${p.relay}</span> <span class="dim">on relay board ${p.relayBoard}</span>`;
const pathRows = [...byBoard.entries()].sort((a, b) => a[0] - b[0]).map(([board, poles]) => `
  <tr><td class="nowrap">Board ${board}</td><td class="mono">${(poles['+'] || poles['−']).channel}</td>
      <td>${relay(poles['+'])}</td><td>${relay(poles['−'])}</td></tr>`).join('');

$('#power-body').innerHTML = `
  <div class="stack">
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>Supply</th><th>Voltage</th><th>Limit</th><th>Feeds</th></tr></thead>
        <tbody>${supplyRows}</tbody>
      </table>
    </div>
    ${byBoard.size ? `
    <div class="table-wrap">
      <table class="data">
        <caption>Each board is switched onto its channel by two relays${relayBoards.length === 1 ? ` on relay board ${relayBoards[0]}` : ''}, one on each terminal</caption>
        <thead><tr><th>Board</th><th>From</th><th>Plus terminal</th><th>Minus terminal</th></tr></thead>
        <tbody>${pathRows}</tbody>
      </table>
    </div>` : `
    <div class="panel pad"><h3>Straight from the supply</h3>
      <p class="dim" style="margin-top:.4rem">No relay board between the supply and the board: ${escape(product.supply.map((s) => s.channel).join(' and '))} feeds it directly, switched by the supply's own output.</p></div>`}
  </div>
  <div class="stack">
    <div class="panel pad">
      <h3 style="margin-bottom:.8rem">Detection</h3>
      <dl class="kv">
        <dt>Positions</dt><dd>${Array.from({ length: product.boards }, (_, i) => i + 1).join(', ')} &mdash; one IO pin each</dd>
        <dt>Start</dt><dd>pin 5 (bit 4, value 16)</dd>
        <dt>Reply read as</dt><dd>${product.detection.hex ? 'hex, explicitly' : 'a number, decimal first'}</dd>
        <dt>Polling</dt><dd>every 0.1 s until start is given</dd>
        <dt>A missing board</dt><dd>${product.boards === 1 ? 'fails as “not detected”; nothing is powered for it' : 'is left out; the others are tested'}</dd>
      </dl>
    </div>
    ${product.electromagnets ? `
    <div class="panel pad"><h3>Electromagnets</h3>
      <p class="dim" style="margin-top:.4rem">The relay boards also drive electromagnets over each board's button, pulsed
        for one second: once to turn the indicators off, once more for the button's own indicator.</p></div>` : ''}
  </div>`;

// --- the camera --------------------------------------------------------------

const leds = product.leds;
const placeholders = leds.length && leds.every((l) => l.known) && !product.calibrations.some((c) => c.sites && c.calibrated);
const coordinates = product.calibrations.find((c) => c.sites);
const thresholds = camera.thresholds.join(' / ');
const exposures = camera.exposures.map((e) => `${Number(e).toLocaleString()} µs`).join(' / ');

$('#camera-intro').textContent =
  `${plural(camera.frames, 'frame')} a cycle at ${camera.width} × ${camera.height}; each indicator is found as a blob ` +
  `in the thresholded frame, then its colour is read from the original. ` +
  (coordinates?.calibrated
    ? `Positions taught on ${day(coordinates.calibrated)}.`
    : placeholders ? 'Not calibrated yet: the positions shown are placeholders.' : '');

const minAreas = [...new Set(leds.map((l) => l.minArea).filter(Boolean))].map((a) => `${a} px`).join(' / ');
$('#camera-settings').innerHTML = `
  <dt>Frame</dt><dd class="num">${camera.width} &times; ${camera.height} px</dd>
  <dt>Exposure</dt><dd class="num">${exposures}</dd>
  <dt>Threshold</dt><dd class="num">${thresholds}</dd>
  <dt>Indicators</dt><dd>${leds.length}${product.boards > 1 ? ` (${leds.filter((l) => l.uut === 0).length} a board)` : ''}</dd>
  <dt>Search window</dt><dd>&plusmn; ${[...new Set(leds.map((l) => l.tol))].join(' / ')} px</dd>
  <dt>Smallest blob</dt><dd>${minAreas || '—'}</dd>`;

const colourChecks = product.checks.filter((c) => c.kind === 'colour');
const targets = new Map();
for (const c of colourChecks) {
  const key = c.bgr.join(',');
  if (!targets.has(key)) targets.set(key, { bgr: c.bgr, tolerance: c.tolerance, tests: [] });
  targets.get(key).tests.push(c.test);
}
if (targets.size) {
  $('#colours').innerHTML = [...targets.values()].map((t) => `
    <div class="swatch"><i style="background:${rgb(t.bgr)}"></i>
      <div><b class="num">B ${t.bgr[0]} &middot; G ${t.bgr[1]} &middot; R ${t.bgr[2]}</b>
        <span>&plusmn; ${t.tolerance} on each channel</span>
        <span class="mono">${escape(range(t.tests))}</span></div></div>`).join('');
} else {
  $('#colours-panel').hidden = true;
}

function range(tests) {
  if (tests.length < 3) return tests.join(', ');
  return `${tests[0]} – ${tests[tests.length - 1]}`;
}

drawFrame();

function drawFrame() {
  const svg = $('#frame');
  if (!leds.length) {
    svg.closest('figure').hidden = true;
    return;
  }
  const xs = leds.map((l) => l.x), ys = leds.map((l) => l.y);
  const margin = 90;
  let x0 = Math.max(0, Math.min(...xs) - margin), x1 = Math.min(camera.width, Math.max(...xs) + margin);
  let y0 = Math.max(0, Math.min(...ys) - margin), y1 = Math.min(camera.height, Math.max(...ys) + margin);
  // never narrower than 3:2, so a single column of indicators still reads as part of a frame
  const minWidth = (y1 - y0) * 1.5;
  if (x1 - x0 < minWidth) {
    const grow = (minWidth - (x1 - x0)) / 2;
    x0 = Math.max(0, x0 - grow);
    x1 = Math.min(camera.width, x1 + grow);
  }
  const w = x1 - x0, h = y1 - y0;
  const u = w / 760;                       // frame units per displayed pixel, roughly
  svg.setAttribute('viewBox', `${x0} ${y0} ${w} ${h}`);

  const parts = [];
  const step = w > 900 ? 200 : 100;
  // a label is left off where it would run past the edge or into the other axis' labels
  for (let x = Math.ceil(x0 / step) * step; x < x1; x += step) {
    parts.push(`<line class="grid-line" x1="${x}" y1="${y0}" x2="${x}" y2="${y1}" vector-effect="non-scaling-stroke"/>`);
    if (x1 - x > 34 * u) parts.push(`<text class="axis" x="${x + 4 * u}" y="${y0 + 14 * u}" font-size="${10 * u}">${x}</text>`);
  }
  for (let y = Math.ceil(y0 / step) * step; y < y1; y += step) {
    parts.push(`<line class="grid-line" x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" vector-effect="non-scaling-stroke"/>`);
    if (y - y0 > 30 * u) parts.push(`<text class="axis" x="${x0 + 4 * u}" y="${y - 4 * u}" font-size="${10 * u}">${y}</text>`);
  }

  if (product.boards > 1) {
    for (let b = 0; b < product.boards; b++) {
      const mine = leds.filter((l) => l.uut === b);
      if (!mine.length) continue;
      const bx0 = Math.min(...mine.map((l) => l.x)) - 26 * u, bx1 = Math.max(...mine.map((l) => l.x)) + 26 * u;
      const by0 = Math.min(...mine.map((l) => l.y)) - 26 * u, by1 = Math.max(...mine.map((l) => l.y)) + 26 * u;
      parts.push(`<rect class="group" x="${bx0}" y="${by0}" width="${bx1 - bx0}" height="${by1 - by0}" rx="${12 * u}" vector-effect="non-scaling-stroke"/>`);
      parts.push(`<text class="group-label" x="${bx0 + 2 * u}" y="${by0 - 7 * u}" font-size="${10.5 * u}">BOARD ${b + 1}</text>`);
    }
  }

  leds.forEach((l, i) => {
    // labels go above when a neighbour on the same row is too close to their right
    const crowded = leds.some((o) => o !== l && Math.abs(o.y - l.y) < 20 && o.x > l.x && o.x - l.x < 60);
    const lx = crowded ? l.x : l.x + 11 * u;
    const ly = crowded ? l.y - 12 * u : l.y + 4 * u;
    parts.push(`<circle class="window" cx="${l.x}" cy="${l.y}" r="${Math.max(l.tol, 9 * u)}" vector-effect="non-scaling-stroke"/>`);
    parts.push(`<circle class="site${placeholders ? ' placeholder' : ''}" data-i="${i}" tabindex="0" cx="${l.x}" cy="${l.y}" r="${4.5 * u}" vector-effect="non-scaling-stroke"><title>${escape(l.tests.join(' / '))}</title></circle>`);
    parts.push(`<text class="label" x="${lx}" y="${ly}" font-size="${11 * u}" text-anchor="${crowded ? 'middle' : 'start'}">${escape(l.name)}</text>`);
  });

  svg.insertAdjacentHTML('beforeend', parts.join(''));
  svg.style.aspectRatio = `${w} / ${h}`;

  $('#frame-caption').textContent =
    `Frame ${camera.width} × ${camera.height} px, shown from x ${Math.round(x0)} to ${Math.round(x1)} and y ${Math.round(y0)} to ${Math.round(y1)}. ` +
    `Each dot is where an indicator is looked for; its ring is the search window.`;

  const tip = $('#tip');
  const show = (event) => {
    const dot = event.target.closest('.site');
    if (!dot) return;
    const l = leds[Number(dot.dataset.i)];
    const box = dot.getBoundingClientRect();
    tip.innerHTML = `<strong>${escape(l.tests.join(' / '))}</strong>` +
      `${product.boards > 1 ? `Board ${l.uut + 1} &middot; ` : ''}x ${l.x}, y ${l.y}<br>window &plusmn;${l.tol} px` +
      `${l.minArea ? ` &middot; blob &gt; ${l.minArea} px` : ''}`;
    tip.style.left = `${box.left + box.width / 2}px`;
    tip.style.top = `${box.top}px`;
    tip.hidden = false;
  };
  const hide = () => { tip.hidden = true; };
  svg.addEventListener('pointerover', show);
  svg.addEventListener('focusin', show);
  svg.addEventListener('pointerout', hide);
  svg.addEventListener('focusout', hide);
}

// --- test points -------------------------------------------------------------

const checks = product.checks;
const kinds = [...new Set(checks.map((c) => c.kind))];
let shown = 'all';

$('#points-intro').textContent =
  `${product.pointsPerBoard} points on every board` +
  (product.boards > 1 ? `, ${product.pointsPerCycle} a cycle across ${product.boards} boards` : '') +
  `. A board with a FAIL leaves the cycle at once` +
  (product.expectedPoints ? `; one short of ${product.expectedPoints} fails at the verdict.` : '.');

function drawKinds() {
  const count = (k) => checks.filter((c) => k === 'all' || c.kind === k).length;
  const name = { all: 'All', current: 'Supply current', voltage: 'DC voltage', lit: 'Indicator lit', dark: 'Indicator dark', colour: 'Indicator colour', value: 'Value' };
  $('#kinds').innerHTML = ['all', ...kinds].map((k) =>
    `<button type="button" class="chip" data-kind="${k}" aria-pressed="${k === shown}">${name[k]} <b>${count(k)}</b></button>`).join('');
}

function readAt(c) {
  if (c.where) return escape(c.where);
  const indicator = c.test.split('_').pop();
  return `Indicator ${escape(indicator)}`;
}

function drawChecks() {
  const rows = [];
  let section = null;
  const stepTitle = (label) => {
    const step = product.sequence.find((s) => s.label === label);
    return step?.title && step.title !== label ? step.title : (TITLES[label] || label);
  };
  for (const c of checks.filter((c) => shown === 'all' || c.kind === shown)) {
    if (c.section !== section) {
      section = c.section;
      rows.push(`<tr class="group"><td colspan="5">${escape(section)} &middot; ${escape(stepTitle(section))}</td></tr>`);
    }
    const swatch = c.kind === 'colour'
      ? `<i style="display:inline-block;width:.85rem;height:.85rem;border-radius:4px;vertical-align:-.12rem;margin-right:.4rem;border:1px solid var(--ring);background:${rgb(c.bgr)}"></i>`
      : '';
    rows.push(`
      <tr>
        <td class="mono">${escape(c.test)}</td>
        <td>${escape(c.what)}</td>
        <td class="dim">${readAt(c)}</td>
        <td class="num">${swatch}${escape(limit(c))}</td>
        <td class="dim">${boardsOf(c.uuts)}</td>
      </tr>`);
  }
  $('#checks').innerHTML = rows.join('');
}

$('#kinds').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-kind]');
  if (!button) return;
  shown = button.dataset.kind;
  drawKinds();
  drawChecks();
});

drawKinds();
drawChecks();

// --- calibrations ------------------------------------------------------------

$('#calibrations').innerHTML = product.calibrations.map((c) => {
  const sentences = c.notes.split(/(?<=\.)\s+/);
  const first = sentences.shift() || '';
  const chips = [];
  if (c.holds) chips.push('keeps the fixture powered');
  if (c.measures.length) chips.push(`measures ${c.measures.join(', ')}`);
  if (c.sites) chips.push(`${c.sites} indicators`);
  if (c.sites && c.minArea) chips.push(`smallest blob ${c.minArea} px`);
  return `
    <div class="panel pad">
      <h3>${escape(c.title)}</h3>
      <p class="small ${c.calibrated ? 'dim' : 'muted'}" style="margin:.25rem 0 .75rem">${c.calibrated ? `Last run ${day(c.calibrated)}` : 'Not recorded as run yet'}</p>
      ${chips.length ? `<ul class="chips" style="margin-bottom:.8rem">${chips.map((t) => `<li class="chip">${escape(t)}</li>`).join('')}</ul>` : ''}
      <p class="dim small">${escape(first)}</p>
      ${sentences.length ? `<details class="more"><summary>More</summary><p>${escape(sentences.join(' '))}</p></details>` : ''}
    </div>`;
}).join('');

// --- when a step fails ------------------------------------------------------

const THEN = {
  SHUTDOWN_ALL: 'Shut down, save, wait for removal',
  DROP: 'End the run — teardown powers off',
  REMOVE: 'Wait for removal'
};

$('#handlers').innerHTML = product.handlers.map((h) => `
  <tr><td class="mono">${escape(h.label)}</td><td>${escape(h.title || '—')}</td>
      <td class="dim">${escape(THEN[h.then] || h.then || '—')}</td></tr>`).join('');

// --- records ----------------------------------------------------------------

const files = product.records.files;
const notes = { 'LOG.txt': 'every step and its outcome', 'DATA.txt': 'every value, verdict and test id' };
const lines = [`<b>Logs/${escape(product.records.folder || product.name)}/</b>`, '└─ &lt;date&gt;/&lt;time&gt;/'];
const width = Math.max(...files.map((f) => f.length)) + 3;    // the notes in one column
files.forEach((f, i) => {
  const branch = i === files.length - 1 ? '└─' : '├─';
  const note = notes[f] || (f.startsWith('Binary') ? 'thresholded' : 'colour');
  lines.push(`   ${branch} ${escape(f.padEnd(width))}<span class="muted">${note}</span>`);
});
lines.push('', `<b>This site</b>  <a href="${resultsLink}">results</a>   <span class="muted">verdict, serial, every point with its limits</span>`);
$('#tree').innerHTML = lines.join('\n');
