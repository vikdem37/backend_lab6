import 'dotenv/config';
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import express from 'express';
import pgPromise from 'pg-promise';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';

// config

const REQUIRED_ENV = ['PORT', 'PUBLIC_BASE_URL', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`Не задано змінні оточення: ${missing.join(', ')} (див. .env.sample)`);
  process.exit(1);
}

const PORT = Number(process.env.PORT);
const BASE_URL = process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const CODE_LENGTH = 6;
const CODE_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;
const RESERVED = ['api', 'docs', 'health'];
const MAX_URL_LENGTH = 2048;

// db

const pgp = pgPromise();
const db = pgp({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  connectionTimeoutMillis: 3000,
});

// httperror error handle

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// db is dead.
// errors are fuel.
// the stack is full.
const DB_DOWN_CODES = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET', '57P01', '57P03'];

function isDatabaseDown(err) {
  return DB_DOWN_CODES.includes(err.code) || /timeout|terminated/i.test(err.message);
}

// input validation
function isReserved(code) {
    return RESERVED.includes(code.toLowerCase());
  }
  
function checkBody(req, allowedFields) {
if (req.is('application/json') === false) {
    throw new HttpError(415, 'Тіло запиту має бути JSON (Content-Type application/json)');
}
const body = req.body;
if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, "Тіло запиту має бути JSON-об'єктом");
}
for (const field of Object.keys(body)) {
    if (!allowedFields.includes(field)) {
    throw new HttpError(400, `Поле ${field} не можна передавати: дозволено лише ${allowedFields.join(', ')}`);
    }
}
return body;
}

function checkTargetUrl(value) {
if (value === undefined) {
    throw new HttpError(400, "Поле url обов'язкове");
}
if (typeof value !== 'string' || value.length > MAX_URL_LENGTH) {
    throw new HttpError(400, `Поле url має бути рядком до ${MAX_URL_LENGTH} символів`);
}
let parsed;
try {
    parsed = new URL(value);
} catch {
    throw new HttpError(400, 'Поле url не є коректною адресою');
}
if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, 'Поле url має бути адресою http або https');
}
if (parsed.origin === new URL(BASE_URL).origin) {
    throw new HttpError(400, 'Поле url не може вести на сам сервіс скорочення');
}
return parsed.href;
}

function checkAlias(value) {
if (typeof value !== 'string' || !CODE_PATTERN.test(value)) {
    throw new HttpError(400, 'Alias має містити 3–32 символи: латинські літери, цифри, - або _');
}
if (isReserved(value)) {
    throw new HttpError(400, `Alias ${value} зарезервовано`);
}
return value;
}

// links

function generateCode() {
let code = '';
for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
}
return code;
}

// link obj
function toLink(row) {
return {
    code: row.code,
    shortUrl: `${BASE_URL}/${row.code}`,
    url: row.url,
    clicks: row.clicks,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
};
}

function notFound(code) {
return new HttpError(404, `Посилання з кодом ${code} не знайдено`);
}

const UNIQUE_VIOLATION = '23505';

async function insertLink(code, url) {
return db.one('INSERT INTO links (code, url) VALUES ($1, $2) RETURNING *', [code, url]);
}

// app

const app = express();

const spec = YAML.parse(readFileSync(new URL('./openapi.yml', import.meta.url), 'utf8'));

app.use(express.json({ limit: '10kb' }));

app.get('/health', async (req, res) => {
    try {
      await db.one('SELECT 1');
    } catch {
      throw new HttpError(503, 'База даних недоступна, спробуйте пізніше');
    }
    res.json({ status: 'ok' });
  });  

app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));

const links = express.Router();

links.route('/')
  .post(async (req, res) => {
    const body = checkBody(req, ['url', 'alias']);
    const url = checkTargetUrl(body.url);

    let row;
    if (body.alias !== undefined) {
      const alias = checkAlias(body.alias);
      try {
        row = await insertLink(alias, url);
      } catch (err) {
        if (err.code === UNIQUE_VIOLATION) throw new HttpError(409, `Alias ${alias} уже зайнятий`);
        throw err;
      }
    } else {
      // there are 56.8 billion possible combinations (unless I calculated wrong)
      // the odds of one collision is impossibly unlikely
      // but never zero.
      for (let attempt = 1; !row; attempt++) {
        const code = generateCode();
        if (isReserved(code)) continue;
        try {
          row = await insertLink(code, url);
        } catch (err) {
          if (err.code !== UNIQUE_VIOLATION || attempt >= 5) throw err;
        }
      }
    }

    res.status(201).location(`/api/v1/links/${row.code}`).json(toLink(row));
  })
  .get(async (req, res) => {
    const rows = await db.any('SELECT * FROM links ORDER BY created_at DESC, code');
    res.json(rows.map(toLink));
  })
  .all((req, res) => {
    res.set('Allow', 'GET, HEAD, POST').status(405).json({ error: `Метод ${req.method} не підтримується` });
  });

links.route('/:code')
  .get(async (req, res) => {
    const row = await db.oneOrNone('SELECT * FROM links WHERE code = $1', [req.params.code]);
    if (!row) throw notFound(req.params.code);
    res.json(toLink(row));
  })
  .patch(async (req, res) => {
    const body = checkBody(req, ['url']);
    const url = checkTargetUrl(body.url);
    const row = await db.oneOrNone(
      'UPDATE links SET url = $2, updated_at = now() WHERE code = $1 RETURNING *',
      [req.params.code, url],
    );
    if (!row) throw notFound(req.params.code);
    res.json(toLink(row));
  })
  .delete(async (req, res) => {
    const result = await db.result('DELETE FROM links WHERE code = $1', [req.params.code]);
    if (result.rowCount === 0) throw notFound(req.params.code);
    res.status(204).end();
  })
  .all((req, res) => {
    res.set('Allow', 'GET, HEAD, PATCH, DELETE').status(405).json({ error: `Метод ${req.method} не підтримується` });
  });


app.use('/api/v1/links', links);

// the whole point of the server
app.route('/:code')
  .head(async (req, res) => {
    const row = CODE_PATTERN.test(req.params.code)
      ? await db.oneOrNone('SELECT url FROM links WHERE code = $1', [req.params.code])
      : null;
    if (!row) throw notFound(req.params.code);
    // res.status(302).location(row.url).set('Cache-Control', 'no-store').end();
    res.redirect(row.url);
  })
  .get(async (req, res) => {
    const row = CODE_PATTERN.test(req.params.code)
      ? await db.oneOrNone('UPDATE links SET clicks = clicks + 1 WHERE code = $1 RETURNING url', [req.params.code])
      : null;
    if (!row) throw notFound(req.params.code);
    // res.status(302).location(row.url).set('Cache-Control', 'no-store').end();
    res.redirect(row.url);
  })
  .all((req, res) => {
    res.set('Allow', 'GET, HEAD').status(405).json({ error: `Метод ${req.method} не підтримується` });
  });


// main error handle

app.use((req, res) => {
  res.status(404).json({ error: `Шлях ${req.path} не існує` });
});

app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Тіло запиту не є коректним JSON' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(400).json({ error: 'Тіло запиту завелике (до 10 КБ)' });
    }
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (isDatabaseDown(err)) {
      return res.status(503).json({ error: 'База даних недоступна, спробуйте пізніше' });
    }
    console.error(err);
    res.status(500).json({ error: 'Внутрішня помилка сервера' });
  });
  

// start

try {
    const { version } = await db.one('SELECT version()');
    console.log(`Підключено до бази: ${version}`);
  } catch (err) {
    console.error(`База даних поки недоступна: ${err.message}`);
  }
  
  app.listen(PORT, () => {
    console.log(`Сервер працює: ${BASE_URL}`);
    console.log(`Документація: ${BASE_URL}/docs`);
  });
  