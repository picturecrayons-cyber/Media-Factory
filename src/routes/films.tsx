import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";

export const Route = createFileRoute("/films")({
  head: () => ({
    meta: [
      { title: "Films | Crayons Bridge" },
      { name: "description", content: "Explore the Crayons Pictures film catalogue." },
    ],
    component: FilmsPage,
  }),
});

const FILMS = [
  { id: "cb8c141dc72d727a53a4f35d8851e100", title: "Jananam 1947 Pranayam Thudarunnu", language: "Malayalam", year: 2024 },
  { id: "f15e0a5385aaf8365f6ad730de747da0", title: "Pranayam 1947", language: "Telugu", year: 2024 },
  { id: "858f0ec5a11bc9acd2e9c20266541a3", title: "Malayalakkara Residency", language: "Malayalam", year: 2014 },
] as const;

function FilmsPage() {
  const [search, setSearch] = useState("");
  const [language, setLanguage] = useState("All");
  const [year, setYear] = useState("All");
  const films = useMemo(() => FILMS.filter((film) => {
    const matchesSearch = `${film.title} ${film.language} ${film.year}`.toLowerCase().includes(search.trim().toLowerCase());
    return matchesSearch && (language === "All" || film.language === language) && (year === "All" || String(film.year) === year);
  }), [search, language, year]);

  return (
    <main className="min-h-screen bg-[#11100f] text-white">
      <header className="border-b border-white/10">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-5 sm:px-6">
          <Link to="/" className="font-display text-xl font-semibold tracking-tight">Crayons Bridge</Link>
          <nav className="flex items-center gap-4 text-sm text-white/70">
            <Link to="/" className="hover:text-white">Home</Link>
            <a href="https://crayonsloop.in" target="_blank" rel="noreferrer" className="font-semibold text-[#e0c18a] hover:text-white">Crayons Loop OTT ↗</a>
          </nav>
        </div>
      </header>
      <section className="border-b border-white/10 bg-[radial-gradient(ellipse_at_top,_rgba(171,132,73,0.2),_transparent_60%)]">
        <div className="mx-auto max-w-7xl px-5 py-14 sm:px-6 sm:py-20">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#c9a96e]">Crayons Pictures · Catalogue</p>
          <h1 className="mt-3 font-display text-4xl font-semibold sm:text-6xl">Films</h1>
          <p className="mt-4 max-w-2xl text-sm leading-6 text-white/60">Explore the film catalogue represented on Crayons Bridge. Streaming and playback are handled separately by Crayons Loop after authorization.</p>
        </div>
      </section>
      <section className="mx-auto max-w-7xl px-5 py-10 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Search films</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search films…" className="h-12 w-full rounded-xl border border-white/15 bg-white/[0.04] px-4 text-sm text-white outline-none placeholder:text-white/40 focus:border-[#c9a96e]" />
          </label>
          <label>
            <span className="sr-only">Filter by language</span>
            <select value={language} onChange={(event) => setLanguage(event.target.value)} className="h-12 w-full rounded-xl border border-white/15 bg-[#211e19] px-4 text-sm text-white sm:w-44">
              <option>All</option><option>Malayalam</option><option>Telugu</option>
            </select>
          </label>
          <label>
            <span className="sr-only">Filter by year</span>
            <select value={year} onChange={(event) => setYear(event.target.value)} className="h-12 w-full rounded-xl border border-white/15 bg-[#211e19] px-4 text-sm text-white sm:w-36">
              <option>All</option><option value="2024">2024</option><option value="2014">2014</option>
            </select>
          </label>
        </div>
        <div className="mt-7 flex items-center justify-between gap-3">
          <h2 className="font-display text-xl font-semibold">Catalogue</h2>
          <span className="text-xs text-white/50">{films.length} of {FILMS.length} films</span>
        </div>
        {films.length ? (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {films.map((film, index) => (
              <article key={film.id} className="group overflow-hidden rounded-2xl border border-white/10 bg-white/[0.035] transition hover:-translate-y-1 hover:border-[#9d8155]/70">
                <div className={`relative grid aspect-[16/10] place-items-center overflow-hidden bg-[radial-gradient(ellipse_at_70%_20%,rgba(201,169,110,0.22),transparent_55%),linear-gradient(135deg,#31291f,#171513)]`}>
                  <span aria-hidden="true" className="font-display text-6xl font-semibold text-white/[0.08]">{String(index + 1).padStart(2, "0")}</span>
                  <span className="absolute bottom-4 left-4 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#e0c18a]">Crayons Pictures</span>
                </div>
                <div className="p-5">
                  <h3 className="font-display text-xl font-semibold leading-snug">{film.title}</h3>
                  <p className="mt-2 text-xs text-white/55">{film.language} · {film.year}</p>
                </div>
              </article>
            ))}
          </div>
        ) : <p className="mt-8 rounded-xl border border-white/10 p-6 text-sm text-white/60">No films match these filters.</p>}
        <p className="mt-8 text-xs leading-5 text-white/40">This is a catalogue showcase, not a streaming page. Public poster files and trailers will be added only after their public-display permissions and asset delivery path are verified. No rights-review, legal, QC or internal workflow information is displayed here.</p>
      </section>
      <footer className="border-t border-white/10 px-5 py-8 text-center text-xs text-white/40">Crayons Bridge · Film business and distribution authorization · <a href="https://crayonsloop.in" target="_blank" rel="noreferrer" className="text-[#e0c18a]">Watch on Crayons Loop ↗</a></footer>
    </main>
  );
}
