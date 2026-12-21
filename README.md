# Movies143

Movies143 is a movie-discovery and personal watchlist website. Users can search movies, view details and posters, save titles to a private account, track their watch status, and receive theatre / OTT availability updates for India.

## Features

- Email and password registration and sign-in
- Movie discovery and search powered by The Movie Database (TMDB)
- Movie details, artwork, release dates and ratings
- Private per-user watchlists
- Watchlist status: To watch, Watching, and Watched
- Edit status and remove saved movies
- Availability checks for theatrical release dates and new OTT providers in India
- In-app availability notifications
- Optional email notifications through Resend
- Responsive desktop and mobile layout
- PostgreSQL persistence and HTTP-only signed session cookies
- No full-movie streaming

## Requirements

- Node.js 20+
- PostgreSQL
- TMDB API key or API Read Access Token

## Local setup

1. Install dependencies with npm install.
2. Create a PostgreSQL database named movies143.
3. Copy .env.example to .env and configure DATABASE_URL, JWT_SECRET, and TMDB_API_KEY.
4. Start the website with npm start.
5. Open http://localhost:10000.

The application creates its tables and indexes on startup.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| DATABASE_URL | Yes | PostgreSQL connection string |
| JWT_SECRET | Yes in production | Secret used to sign sessions |
| TMDB_API_KEY | Yes for movie search | TMDB v3 API key or v4 read access token |
| RESEND_API_KEY | No | Enables email alerts |
| RESEND_FROM_EMAIL | No | Verified sender address for Resend |
| NODE_ENV | No | Set to production on Render |

Never commit .env, API keys, database passwords, or JWT secrets to GitHub.

## Availability notifications

When a signed-in user opens the alerts page, Movies143 checks saved titles whose availability data has not been refreshed in the previous 12 hours. It compares India theatrical-release and watch-provider data and creates in-app notifications when new information is detected. Email delivery is optional and requires a verified Resend sender.

The free web service may sleep while idle, so checks are initiated when users access the website. For guaranteed scheduled background checks, configure a separate scheduled job on a plan that supports it.

Availability information is supplied by TMDB and should be treated as a guide; provider catalogues and theatrical schedules can change.

## Deploy to Render

The repository includes render.yaml for a Node web service and PostgreSQL database in Singapore.

1. Push this repository branch to GitHub.
2. In Render, create a new Blueprint and select this repository and the movies143-rebuild branch.
3. Review the planned service and database before applying.
4. Add TMDB_API_KEY in the service environment settings.
5. Add RESEND_API_KEY and RESEND_FROM_EMAIL only when email alerts are configured.
6. Deploy and check /health.

**Database warning:** Render's free PostgreSQL offering is temporary and has a limited lifetime. Do not use a temporary free database for important long-term watchlist data. Upgrade the database or connect a persistent PostgreSQL provider before relying on production data.

## Security

- Passwords are hashed with bcrypt.
- Database queries are parameterized.
- Each watchlist and notification query is scoped to the signed-in user.
- Sessions use HTTP-only cookies.
- Registration and login endpoints are rate-limited.
- API credentials are kept server-side.
