import 'dotenv/config';
import express from 'express';

// config

const REQUIRED_ENV = ['PORT', 'PUBLIC_BASE_URL', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`Не задано змінні оточення: ${missing.join(', ')} (див. .env.sample)`);
  process.exit(1);
}

const PORT = Number(process.env.PORT);
const BASE_URL = process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');

// app

const app = express();

// 404 error handle
app.use((req, res) => {
  res.status(404).json({ error: `Шлях ${req.path} не існує` });
});

// start

app.listen(PORT, () => {
  console.log(`Сервер працює: ${BASE_URL}`);
});
