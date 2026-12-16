# ReelVault — Your Cinema Journal

A personal Telugu-cinema-inspired movie diary. Track films watched in theatres and on OTT, remember dates and times, rate and review movies, save favourites, and export your journal.

## Features

- Email/password registration and sign-in
- Private, per-user movie collection
- Theatre and OTT categories
- Watched date and time, release year, language and platform
- 0–10 rating, review, poster URL and favourites
- Search, filters and sorting
- Collection statistics
- CSV export
- Responsive desktop and mobile layout
- PostgreSQL persistence and secure HTTP-only session cookies

## Local setup

1. Install Node.js 20 or newer and PostgreSQL.
2. Create a database named `reelvault`.
3. Copy `.env.example` to `.env` and set `DATABASE_URL` and a long random `JWT_SECRET`.
4. Run:

```bash
npm install
npm start
```

5. Open http://localhost:10000

The app creates its tables and indexes automatically when it starts.

## Render deployment

The repository includes `render.yaml` for a Render Blueprint. It defines a Node web service and a PostgreSQL database in Singapore. The Blueprint uses generated JWT signing secret and an internal database connection.

**Free-plan note:** Render's free PostgreSQL database is temporary (30 days). Upgrade the database before that period ends to retain your data. The free web service may spin down when idle.

## Security notes

- Passwords are hashed with bcrypt.
- API queries are parameterized.
- Each movie is scoped to its signed-in owner.
- Session tokens are stored in HTTP-only, SameSite cookies.
- Authentication endpoints are rate-limited.
- Configure a unique secret through Render environment variables; never commit `.env`.

## API

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `GET /api/movies`
- `POST /api/movies`
- `PUT /api/movies/:id`
- `DELETE /api/movies/:id`
- `GET /api/stats`
- `GET /health`
