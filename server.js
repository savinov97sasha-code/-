const express = require('express');
const session = require('express-session');
const { Redis } = require('@upstash/redis');

const PORT = process.env.PORT || 3000;
const SITE_PASSWORD = process.env.SITE_PASSWORD;
const API_KEY = process.env.API_KEY;
const SESSION_SECRET = process.env.SESSION_SECRET || 'change-me';
const DATA_KEY = 'planfakt:data';

const redis = process.env.UPSTASH_REDIS_REST_URL
  ? new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN,
    })
  : null;

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false }));
app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 24 * 7 },
  })
);

function requireAuth(req, res, next) {
  if (req.session.authenticated) return next();
  res.redirect('/login');
}

app.get('/login', (req, res) => {
  res.send(renderLoginPage());
});

app.post('/login', (req, res) => {
  if (req.body.password && SITE_PASSWORD && req.body.password === SITE_PASSWORD) {
    req.session.authenticated = true;
    return res.redirect('/');
  }
  res.send(renderLoginPage('Неверный пароль'));
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/login'));
});

app.get('/', requireAuth, async (req, res) => {
  const data = await loadData();
  res.send(renderDashboard(data));
});

// Принимает свежие данные от агента (daily_agent.ps1) после обновления план-факта
app.post('/api/data', async (req, res) => {
  if (!API_KEY || req.headers['x-api-key'] !== API_KEY) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  if (!redis) return res.status(500).json({ error: 'storage not configured' });
  await redis.set(DATA_KEY, JSON.stringify(req.body));
  res.json({ ok: true });
});

async function loadData() {
  if (!redis) return null;
  const raw = await redis.get(DATA_KEY);
  if (!raw) return null;
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

function renderLoginPage(error) {
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>Вход — План-факт</title>
<style>
body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
form{background:#1e293b;padding:32px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.4);width:280px}
h1{font-size:18px;margin:0 0 16px}
input{width:100%;padding:10px;margin-bottom:12px;border-radius:6px;border:1px solid #334155;background:#0f172a;color:#e2e8f0;box-sizing:border-box}
button{width:100%;padding:10px;border:none;border-radius:6px;background:#3b82f6;color:#fff;font-weight:600;cursor:pointer}
.error{color:#f87171;margin-bottom:12px;font-size:14px}
</style></head>
<body>
<form method="post" action="/login">
<h1>План-факт Павлика</h1>
${error ? `<div class="error">${error}</div>` : ''}
<input type="password" name="password" placeholder="Пароль" autofocus required>
<button type="submit">Войти</button>
</form>
</body></html>`;
}

function renderDashboard(data) {
  const updatedAt = data && data.updatedAt ? new Date(data.updatedAt).toLocaleString('ru-RU') : '—';
  const sites = (data && data.sites) || {};
  const siteNames = Object.keys(sites);

  const tables = siteNames.length
    ? siteNames.map((siteName) => renderSiteTable(siteName, sites[siteName])).join('')
    : '<p>Данных пока нет.</p>';

  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>План-факт Павлика</title>
<style>
body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:24px}
header{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px}
h1{font-size:20px;margin:0}
.meta{color:#94a3b8;font-size:13px}
form{margin:0}
button{padding:6px 14px;border:none;border-radius:6px;background:#334155;color:#e2e8f0;cursor:pointer}
table{border-collapse:collapse;width:100%;margin-bottom:32px;background:#1e293b;border-radius:8px;overflow:hidden}
th,td{padding:8px 12px;text-align:right;border-bottom:1px solid #334155;font-size:14px}
th:first-child,td:first-child{text-align:left}
th{background:#273449;color:#94a3b8;font-weight:600}
h2{font-size:16px;margin:24px 0 8px}
</style></head>
<body>
<header>
<div>
<h1>План-факт Павлика</h1>
<div class="meta">Обновлено: ${updatedAt}</div>
</div>
<form method="post" action="/logout"><button type="submit">Выйти</button></form>
</header>
${tables}
</body></html>`;
}

function renderSiteTable(siteName, rows) {
  rows = rows || [];
  const body = rows
    .map(
      (r) => `<tr>
<td>${escapeHtml(r.model || '')} (${escapeHtml(r.gnum || '')})</td>
<td>${fmt(r.motoHours)}</td>
<td>${fmt(r.ar)}</td>
<td>${fmt(r.ppr)}</td>
<td>${fmt(r.kgsh)}</td>
<td>${fmt(r.ktg)}</td>
</tr>`
    )
    .join('');

  return `<h2>${escapeHtml(siteName)}</h2>
<table>
<thead><tr><th>Техника</th><th>Мото-часы</th><th>АР</th><th>ППР/ТО</th><th>КГШ</th><th>КТГ</th></tr></thead>
<tbody>${body || '<tr><td colspan="6">Нет данных</td></tr>'}</tbody>
</table>`;
}

function fmt(v) {
  if (v === undefined || v === null || v === '') return '—';
  return typeof v === 'number' ? v.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) : v;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
