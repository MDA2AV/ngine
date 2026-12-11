// Shared by every page: the theme toggle, and what the pages say about the
// products. The products come from products.json, which tools/website_data.py
// writes from the station's own tables -- nothing here is typed in twice.

const root = document.documentElement;
const systemDark = matchMedia('(prefers-color-scheme: dark)');

/** The theme in force: the one somebody picked, else the system's. */
export const theme = () => root.dataset.theme || (systemDark.matches ? 'dark' : 'light');

function describe(button) {
  const next = theme() === 'dark' ? 'light' : 'dark';
  button.setAttribute('aria-label', `Switch to the ${next} theme`);
  button.title = `Switch to the ${next} theme`;
}

for (const button of document.querySelectorAll('.theme')) {
  describe(button);
  button.addEventListener('click', () => {
    const next = theme() === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('ngwart-theme', next); } catch { /* private mode: this page only */ }
    describe(button);
  });
}

systemDark.addEventListener('change', () => document.querySelectorAll('.theme').forEach(describe));

// --- text ------------------------------------------------------------------

export const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const trim = (n) => Number.isInteger(n) ? String(n) : String(+n.toFixed(3));

/** "0.262 – 0.370 A", "> 15 px", "dark" -- a check's limit in words. */
export function limit(check) {
  const unit = check.unit ? ` ${check.unit}` : '';
  switch (check.kind) {
    case 'lit': return `area > ${check.low} px`;
    case 'dark': return 'no blob in its window';
    case 'colour': return `± ${check.tolerance} on each channel`;
    default:
      return `${check.low.replace('-', '−')} – ${check.high.replace('-', '−')}${unit}`;
  }
}

/** "CH1 · 13.5 V · 2 A limit", or "CH1 + CH2 · 14 V · 1 A each". */
export function supplyText(product) {
  const s = product.supply;
  if (!s.length) return '—';
  const volts = [...new Set(s.map((c) => c.volts))];
  const amps = [...new Set(s.map((c) => c.amps))];
  const channels = s.map((c) => c.channel).join(' + ');
  const each = s.length > 1 ? ' each' : ' limit';
  return `${channels} · ${volts.map(trim).join('/')} V · ${amps.map(trim).join('/')} A${each}`;
}

/** What a product checks, as a short list: "current, 32 voltages, 18 indicators". */
export function checksText(product) {
  // checks are already one per test across boards
  const per = (kind) => product.checks.filter((c) => c.kind === kind);
  const parts = [];
  const currents = new Set(per('current').map((c) => c.test));
  if (currents.size) parts.push(currents.size === 1 ? 'supply current' : `${currents.size} currents`);
  const volts = new Set(per('voltage').map((c) => c.test));
  if (volts.size) parts.push(`${volts.size} voltages`);
  const indicators = new Set(product.leds.filter((l) => l.uut === 0).map((l) => l.name));
  if (indicators.size) parts.push(`${indicators.size} indicators a board`);
  if (product.electromagnets) parts.push('the button');
  return parts.join(', ');
}

export const boardsText = (n) => `${n} board${n === 1 ? '' : 's'}`;

/** A CSS colour from a check's BGR target -- the camera's channel order. */
export const rgb = (bgr) => `rgb(${bgr[2]}, ${bgr[1]}, ${bgr[0]})`;

export function ago(iso) {
  if (!iso) return 'never';
  const seconds = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}

export const day = (iso) => iso
  ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  : '';

// --- data ------------------------------------------------------------------

let products;

export function loadProducts() {
  products ??= fetch('products.json')
    .then((response) => {
      if (!response.ok) throw new Error(`products.json: ${response.status}`);
      return response.json();
    })
    .then((data) => data.products);
  return products;
}

/** The site's own summary, or null when it cannot be had. */
export async function loadSummary() {
  try {
    const response = await fetch('api/summary');
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

const arrow = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg>';

/** A product's card; `about` adds its description and calibrations, for the products page. */
export function productCard(p, { about = false } = {}) {
  const figures = [
    [p.boards, `board${p.boards === 1 ? '' : 's'} a cycle`],
    [p.pointsPerBoard, 'points a board'],
    [p.camera.frames, `camera frame${p.camera.frames === 1 ? '' : 's'}`],
    ...(about ? [[p.calibrations.length, `calibration${p.calibrations.length === 1 ? '' : 's'}`]] : [])
  ];
  return `
    <a class="panel product-card${about ? ' wide' : ''}" href="product.html?id=${encodeURIComponent(p.id)}">
      <h3>${escape(p.name)}${p.status ? ` <span class="tag new">${escape(p.status)}</span>` : ''}</h3>
      <p class="tagline">${escape(p.tagline)}</p>
      ${about ? `<p class="about">${escape(p.about)}</p>` : ''}
      <dl>${figures.map(([n, what]) => `<div><dt>${n}</dt><dd>${what}</dd></div>`).join('')}</dl>
      <span class="go">The test in detail ${arrow}</span>
    </a>`;
}
