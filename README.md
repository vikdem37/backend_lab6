# backend_lab6
link shortener

Express.js 5 + PostgreSQL 18 у Docker. Контракт API — `openapi.yml` (OpenAPI 3.1).

## Запуск

    git clone https://github.com/vikdem37/backend_lab6.git
    cd backend_lab6
    cp .env.example .env
    #  заповніть .env
    docker compose up --build

- Документація й перевірка API: http://localhost:8080/docs
- Стан сервера і бази: http://localhost:8080/health
- Коротке посилання: http://localhost:8080/{code}

## Перевірка специфікації

    npx @redocly/cli lint openapi.yml
