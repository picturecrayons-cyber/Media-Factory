import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { listPublicBridgeFilms } from "@/lib/bridge/public-catalog";

export const Route = createFileRoute("/films")({
  loader: () => listPublicBridgeFilms(),
  component: PublicFilms,
});

function PublicFilms() {
  const films = Route.useLoaderData();
  const [search, setSearch] = useState("");
  const [language, setLanguage] = useState("all");
  const languages = useMemo(
    () => [...new Set(films.map((film) => film.language).filter(Boolean))].sort(),
    [films],
  );
  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return films.filter((film) => {
      const matchesSearch =
        !query ||
        [film.name, film.synopsis, film.language, film.country_of_origin]
          .filter(Boolean)
          .some((value) => String(value).toLocaleLowerCase().includes(query));
      return matchesSearch && (language === "all" || film.language === language);
    });
  }, [films, search, language]);

  return (
    <div className="min-h-screen bg-white text-fg antialiased">
      <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-4 sm:px-6 lg:px-8">
          <Link to="/" className="font-display text-xl font-semibold tracking-tight">Crayons Bridge</Link>
          <nav className="flex items-center gap-4 text-sm">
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
            Explore titles cleared for buyer discovery through Bridge. Request buyer access to discuss licensing and authorized screeners.
          </p>
        </div>

        <div className="mt-9 flex flex-col gap-3 rounded-2xl border border-line bg-surface/60 p-4 sm:flex-row">
          <label className="flex-1">
            <span className="sr-only">Search films</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search title, synopsis or country"
              className="h-11 w-full rounded-xl border border-line bg-white px-4 text-sm outline-none focus:border-accent"
            />
          </label>
          <label>
            <span className="sr-only">Filter by language</span>
            <select
              value={language}
              onChange={(event) => setLanguage(event.target.value)}
              className="h-11 min-w-44 rounded-xl border border-line bg-white px-3 text-sm outline-none focus:border-accent"
            >
              <option value="all">All languages</option>
              {languages.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
        </div>

        <div className="mt-7 flex items-center justify-between">
          <p className="text-sm text-muted">{visible.length} {visible.length === 1 ? "film" : "films"}</p>
          <p className="text-xs text-muted">Only currently authorized titles are listed</p>
        </div>

        {visible.length ? (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((film) => (
              <article key={film.id} className="flex min-h-64 flex-col rounded-2xl border border-line bg-white p-6 shadow-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-muted">{film.language}</span>
                  {film.year ? <span className="text-xs text-muted">{film.year}</span> : null}
                </div>
                <h2 className="mt-5 font-display text-2xl font-semibold tracking-tight">{film.name}</h2>
                <p className="mt-3 line-clamp-4 flex-1 text-sm leading-6 text-muted">{film.synopsis || "Synopsis available to verified buyers."}</p>
                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4 text-xs text-muted">
                  {film.content_type ? <span>{film.content_type}</span> : null}
                  {film.runtime_minutes ? <span>· {film.runtime_minutes} min</span> : null}
                  {film.country_of_origin ? <span>· {film.country_of_origin}</span> : null}
                </div>
                <Link to="/signup" search={{ role: "buyer" }} className="mt-5 text-sm font-semibold text-accent hover:underline">
                  Request buyer access →
                </Link>
              </article>
            ))}
          </div>
        ) : (
          <div className="mt-6 rounded-2xl border border-dashed border-line bg-surface/40 px-6 py-16 text-center">
            <h2 className="font-display text-xl font-semibold">No films available to display</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted">
              {films.length
                ? "No titles match these filters. Try another search or language."
                : "The buyer catalogue is currently empty. Titles appear here only after all Bridge publication and buyer-discovery checks are complete."}
            </p>
            {films.length ? <button onClick={() => { setSearch(""); setLanguage("all"); }} className="mt-4 text-sm font-semibold text-accent hover:underline">Clear filters</button> : null}
          </div>
        )}
      </main>
      <footer className="mt-16 border-t border-line bg-surface px-5 py-8 text-center text-xs text-muted">
        Crayons Bridge · Professional film discovery and licensing · <a href="https://crayonsloop.in/" className="font-semibold hover:text-fg">Watch on Crayons Loop</a>
      </footer>
    </div>
  );
}
