import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { listPublicBridgeFilms } from "@/lib/bridge/public-catalog";

export const Route = createFileRoute("/films")({
  loader: () => listPublicBridgeFilms(),
  component: PublicFilms,
  pendingComponent: CataloguePending,
  errorComponent: CatalogueError,
});

function CataloguePending() {
  return (
    <main className="grid min-h-screen place-items-center bg-white p-6 text-fg">
      <p className="text-sm text-muted" role="status">Loading the Bridge film catalogue…</p>
    </main>
  );
}

function CatalogueError() {
  return (
    <main className="grid min-h-screen place-items-center bg-white p-6 text-fg">
      <section className="max-w-lg rounded-2xl border border-line p-6 text-center">
        <h1 className="font-display text-2xl font-semibold">Catalogue temporarily unavailable</h1>
        <p className="mt-2 text-sm text-muted">The catalogue could not be loaded. Please try again later.</p>
        <Link to="/" className="mt-4 inline-block text-sm font-semibold text-accent">Return to Bridge home</Link>
      </section>
    </main>
  );
}

function PublicFilms() {
  const films = Route.useLoaderData();
  const [search, setSearch] = useState("");
  const [language, setLanguage] = useState("all");
  const [genre, setGenre] = useState("all");
  const [year, setYear] = useState("all");

  const languages = useMemo(
    () => [...new Set(films.map((film) => film.language).filter(Boolean))].sort(),
    [films],
  );
  const genres = useMemo(
    () => [...new Set(films.flatMap((film) => film.genres ?? []).filter(Boolean))].sort(),
    [films],
  );
  const years = useMemo(
    () => [...new Set(films.map((film) => film.year).filter((value): value is number => value != null))]
      .sort((a, b) => b - a),
    [films],
  );

  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return films.filter((film) => {
      const searchable = [
        film.name,
        film.synopsis,
        film.language,
        film.country_of_origin,
        ...(film.genres ?? []),
      ];
      const matchesSearch = !query ||
        searchable.filter(Boolean).some((value) => String(value).toLocaleLowerCase().includes(query));
      return matchesSearch &&
        (language === "all" || film.language === language) &&
        (genre === "all" || (film.genres ?? []).includes(genre)) &&
        (year === "all" || String(film.year ?? "") === year);
    });
  }, [films, search, language, genre, year]);

  function clearFilters() {
    setSearch("");
    setLanguage("all");
    setGenre("all");
    setYear("all");
  }

  return (
    <div className="min-h-screen bg-white text-fg antialiased">
      <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-4 sm:px-6 lg:px-8">
          <Link to="/" className="font-display text-xl font-semibold tracking-tight">Crayons Bridge</Link>
          <nav aria-label="Catalogue navigation" className="flex items-center gap-4 text-sm">
            <Link to="/" className="text-muted hover:text-fg">Home</Link>
            <Link to="/login" className="font-semibold text-muted hover:text-fg">Sign in</Link>
            <Link to="/signup" search={{ role: "buyer" }} className="rounded-full bg-fg px-4 py-2 font-semibold text-white">Buyer access</Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-12 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Buyer Catalogue</p>
          <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight sm:text-5xl">Films available for professional discovery.</h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-muted">
            Explore titles cleared for buyer discovery through Bridge. Licensing and screener access remain subject to buyer verification and title-specific authorization.
          </p>
        </div>

        <div className="mt-9 grid gap-3 rounded-2xl border border-line bg-surface/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="lg:col-span-1">
            <span className="sr-only">Search films</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search title, synopsis or genre"
              className="h-11 w-full rounded-xl border border-line bg-white px-4 text-sm outline-none focus:border-accent"
            />
          </label>
          <label>
            <span className="sr-only">Filter by language</span>
            <select value={language} onChange={(event) => setLanguage(event.target.value)} className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm">
              <option value="all">All languages</option>
              {languages.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label>
            <span className="sr-only">Filter by genre</span>
            <select value={genre} onChange={(event) => setGenre(event.target.value)} className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm">
              <option value="all">All genres</option>
              {genres.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label>
            <span className="sr-only">Filter by year</span>
            <select value={year} onChange={(event) => setYear(event.target.value)} className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm">
              <option value="all">All years</option>
              {years.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
        </div>

        <div className="mt-7 flex items-center justify-between gap-3">
          <p className="text-sm text-muted">{visible.length} {visible.length === 1 ? "film" : "films"}</p>
          {(search || language !== "all" || genre !== "all" || year !== "all") ? (
            <button type="button" onClick={clearFilters} className="text-xs font-semibold text-accent hover:underline">Clear filters</button>
          ) : null}
          <p className="hidden text-xs text-muted sm:block">Only currently authorized titles are listed</p>
        </div>

        {visible.length ? (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((film) => (
              <article key={film.id} className="flex min-h-64 flex-col rounded-2xl border border-line bg-white p-6 shadow-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-muted">{film.language}</span>
                  <span className="rounded-full border border-line px-3 py-1 text-xs font-medium text-muted">{film.availability_status.replaceAll("_", " ")}</span>
                  {film.year ? <span className="text-xs text-muted">{film.year}</span> : null}
                </div>
                <h2 className="mt-5 font-display text-2xl font-semibold tracking-tight"><Link to="/films/$slug" params={{ slug: film.slug }} className="hover:text-accent">{film.name}</Link></h2>
                <p className="mt-3 line-clamp-4 flex-1 text-sm leading-6 text-muted">{film.synopsis || "Synopsis available to verified buyers."}</p>
                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4 text-xs text-muted">
                  {film.content_type ? <span>{film.content_type}</span> : null}
                  {film.runtime_minutes ? <span>· {film.runtime_minutes} min</span> : null}
                  {film.country_of_origin ? <span>· {film.country_of_origin}</span> : null}
                </div>
                {(film.genres ?? []).length ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {film.genres.map((item) => <span key={item} className="rounded-full bg-surface px-2.5 py-1 text-xs text-muted">{item}</span>)}
                  </div>
                ) : null}
                <Link to="/films/$slug" params={{ slug: film.slug }} className="mt-5 text-sm font-semibold text-accent hover:underline">
                  View film details
                </Link>
              </article>
            ))}
          </div>
        ) : (
          <div className="mt-6 rounded-2xl border border-dashed border-line bg-surface/40 px-6 py-16 text-center">
            <h2 className="font-display text-xl font-semibold">No films available to display</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted">
              {films.length
                ? "No titles match these filters. Try another search or clear the filters."
                : "The buyer catalogue is currently empty. Titles appear here only after all Bridge publication and buyer-discovery checks are complete."}
            </p>
            {films.length ? <button type="button" onClick={clearFilters} className="mt-4 text-sm font-semibold text-accent hover:underline">Clear filters</button> : null}
          </div>
        )}
      </main>
      <footer className="mt-16 border-t border-line bg-surface px-5 py-8 text-center text-xs text-muted">
        Crayons Bridge · Professional film discovery and licensing · <a href="https://crayonsloop.in/" className="font-semibold hover:text-fg">Watch on Crayons Loop</a>
      </footer>
    </div>
  );
}
