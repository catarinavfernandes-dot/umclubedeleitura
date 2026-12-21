# Um Clube de Leitura

Site of a book club: books read month by month, nominated books that lost, vote results, club and Goodreads ratings, and live voting at the monthly meeting ("Encontro").

Live: https://catarinavfernandes-dot.github.io/umclubedeleitura/

## Stack

- Static site, no build step: `index.html`, `style.css`, `app.js` (one ES module, vanilla JS), `config.js`.
- Hosted on GitHub Pages from `main`, root folder. A push to `main` deploys in about a minute.
- Data in Supabase (Postgres). `config.js` has the project URL and the publishable key, which is safe to be public.
- supabase-js is loaded from jsdelivr. Covers: `books.cover_url` first (Goodreads images or files in `capas/`), otherwise the Open Library search API, cached in localStorage.
- Hash routes: `#/` Lidos, `#/nomeados`, `#/votacoes`, `#/reuniao` (the tab is labelled "Encontro"; the route name stayed).
- Cache busting: bump `?v=N` on `style.css`, `config.js` and `app.js` in `index.html` on every change, or browsers show the old version.

## Data and security

- Tables: `members`, `rounds`, `books`, `scores`, `live_votes`, `settings`. Anyone can read (RLS select policies). Nobody can write directly.
- Every write goes through a `SECURITY DEFINER` RPC that checks a code. The codes are stored only as sha256 hashes in `settings`, which nobody can read.
- Two codes (after Migration 02):
  - club code: vote (`cast_votes`), score (`save_score`), add a book to an open round (`add_round_book`);
  - admin code: everything else (`save_book`, `delete_book`, `save_member`, `open_round`, `set_round_deadline`, `close_round`, `reopen_round`, `delete_round`).
- The front end asks `check_admin` to decide which controls to show. If that function does not exist yet, it falls back to treating the club code as admin.
- Never commit the codes. They live outside the repo.
- `save_book` updates only the keys present in the JSON, so partial updates are safe.

## Migrations

- The schema is `supabase/schema.sql` plus numbered migrations `supabase/migracao-NN.sql`.
- Catarina runs each migration by hand in the Supabase SQL Editor and saves it as a query. There is no CLI or connector.
- Every migration file starts with the line `-- Nome: Migration NN`, which is her name for the saved query.
- End migrations with `notify pgrst, 'reload schema';`. Keep them idempotent where possible (`if not exists`, `create or replace`).
- The front end must keep working before a new migration has been run (feature-detect and fall back).
- A GitHub Action (`.github/workflows/keepalive.yml`) pings Supabase every 3 days so the free project does not pause.

## Content and language

- The UI is in European Portuguese (pt-PT). Write all user-facing text in pt-PT. The phrase "nothing to see yet" on future-month cards is in English on purpose.
- The site is shared with club members, so it must never show behind-the-scenes notes or developer comments.
- Do not store phone numbers or other personal details of members.

## Design decisions

- Fonts: Source Serif 4 for titles and body, Source Sans 3 for small UI text (both Google Fonts).
- The site is always dark (`#121212`). Only the header band behind the logo and title is navy `#123a73`. The accent is the orange of the mascot's hair, `#f88c22`. Bars use sky blue `#4a7cc4`.
- Covers sit on a muted backdrop (`--coverbg`). Every card has the same cover height, with or without an image.
- The navigation bar is sticky. `scrollbar-gutter: stable` stops the header from shifting between pages.
- On Lidos: search plus two icon buttons (filter popover; list/gallery toggle). Years can be collapsed, and that state is saved in localStorage.
- Future months show a placeholder card with `mascote.png` (the blindfolded mascot) and "nothing to see yet". A round that is being voted on shows "Em deliberação" with a countdown.
- In the book detail, clicking the cover opens a zoomed view that closes on ×, Esc or a click anywhere, and the detail stays open.
- The footer year is set from the current date.
- Votações: every book name is a link that opens its detail, with the author shown, and the month header shows "N livros · M votos".
- Nomeados: each row has a small cover thumbnail and the Goodreads rating.
- Sócias: an admin-only page (nav link hidden without the admin code) to see members and mark them as active or inactive.

## Open questions

- Selection month vs reading month (for example, chosen in December, read in January) is not yet modelled.
- The product roadmap is in a separate doc that Catarina has.
