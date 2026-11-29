import 'dotenv/config';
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

// db

const pgp = pgPromise();
const db = pgp({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  connectionTimeoutMillis: 3000, // недоступна база → помилка за 3 с, а не очікування без кінця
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
  