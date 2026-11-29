import { createFileRoute, Link, notFound } from "@tanstack/react-router";

export const Route = createFileRoute("/films/$id")({
  head: ({ params }) => {
    const film = FILMS.find((item) => item.id === params.id);
    return { meta: [{ title: film ? `${film.title} | Crayons Pictures` : "Film | Crayons Bridge" }] };
  },
  component: FilmDetailPage,
});

const FILMS = [
  { id: "cb8c141dc72d727a53a4f35d8851e100", title: "Jananam 1947 Pranayam Thudarunnu", language: "Malayalam", year: 2024 },
  { id: "f15e0a5385aaf8365f6ad730de747da0", title: "Pranayam 1947", language: "Telugu", year: 2024 },
  { id: "858f0ec5a11bc9acd2e9c20266541a3", title: "Malayalakkara Residency", language: "Malayalam", year: 2014 },
] as const;

function FilmDetailPage() {
  const { id } = Route.useParams();
  const film = FILMS.find((item) => item.id === id);
  if (!film) throw notFound();

  return (
    <main className="min-h-screen bg-[#11100f] text-white">
      <header className="border-b border-white/10 px-5 py-5 sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <Link to="/" className="font-display text-xl font-semibold">Crayons Bridge</Link>
          <Link to="/films" className="text-sm text-white/65 hover:text-white">← All films</Link>
        </div>
      </header>
      <section className="mx-auto grid max-w-6xl gap-8 px-5 py-12 sm:px-6 sm:py-20 md:grid-cols-[minmax(0,1.4fr)_minmax(240px,0.6fr)] md:items-center">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#c9a96e]">Crayons Pictures · Film profile</p>
          <h1 className="mt-4 max-w-3xl font-display text-4xl font-semibold leading-tight sm:text-6xl">{film.title}</h1>
          <p className="mt-5 text-sm text-white/60">{film.language} · {film.year}</p>
          <p className="mt-7 max-w-2xl text-sm leading-6 text-white/55">This film profile presents public catalogue information only. Distribution availability and streaming access are handled separately through Crayons Loop and require their own authorization.</p>
          <a href="https://crayonsloop.in" target="_blank" rel="noreferrer" className="mt-8 inline-flex min-h-11 items-center rounded-full bg-[#c9a96e] px-6 text-sm font-semibold text-[#17130e] hover:bg-[#e0c18a]">Visit Crayons Loop OTT ↗</a>
        </div>
        <div className="grid aspect-[4/5] place-items-center rounded-3xl border border-[#9d8155]/35 bg-[radial-gradient(ellipse_at_70%_20%,rgba(201,169,110,0.24),transparent_55%),linear-gradient(145deg,#30271d,#171513)]">
          <span className="font-display text-8xl font-semibold text-white/10">C</span>
        </div>
      </section>
      <footer className="border-t border-white/10 px-5 py-8 text-center text-xs text-white/40">Crayons Bridge · Film business and distribution authorization</footer>
    </main>
  );
}
