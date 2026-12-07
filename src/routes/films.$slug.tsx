import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useState } from "react";
import { getPublicBridgeFilm, submitCatalogueBuyerEnquiry, getAuthorizedScreener } from "@/lib/bridge/public-catalog";

export const Route = createFileRoute("/films/$slug")({
  loader: async ({ params }) => {
    const film=await getPublicBridgeFilm({data:{slug:params.slug}});
    if(!film) throw notFound();
    return film;
  },
  component: FilmDetail,
});

function FilmDetail() {
  const film=Route.useLoaderData();
  const [contactName,setContactName]=useState("");
  const [companyName,setCompanyName]=useState("");
  const [country,setCountry]=useState("");
  const [phone,setPhone]=useState("");
  const [message,setMessage]=useState("Please share licensing availability and next steps for this title.");
  const [status,setStatus]=useState("");
  const [screener,setScreener]=useState<{url:string;expiresIn:number}|null>(null);
  const [submitting,setSubmitting]=useState(false);

  async function submitEnquiry(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setStatus("Submitting enquiry…");
    try {
      const result=await submitCatalogueBuyerEnquiry({data:{
        titleId:film.id,contactName,companyName,country,phone:phone||undefined,message,
      }});
      setStatus(result.accepted?"Enquiry submitted to the Bridge buyer desk.":"Unable to submit enquiry.");
    } catch {
      setStatus("Sign in with a verified Buyer account to submit this enquiry.");
    } finally {
      setSubmitting(false);
    }
  }

  async function checkScreener() {
    setStatus("Checking title-specific Bridge authorization…");
    try {
      const result=await getAuthorizedScreener({data:{titleId:film.id}});
      if(result.authorized) {
        setScreener({url:result.url,expiresIn:result.expiresIn});
        setStatus("Authorized screener link issued for 2 minutes. Master downloads remain separately restricted.");
      } else {
        setStatus("No active Bridge screener grant exists for this buyer and title. Submit an enquiry for review.");
      }
    } catch {
      setStatus("Sign in with a verified Buyer account. A valid Bridge title grant is also required.");
    }
  }

  return (
    <main className="min-h-screen bg-white text-fg">
      <header className="border-b border-line px-5 py-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <Link to="/films" className="font-display text-xl font-semibold">Crayons Bridge</Link>
          <Link to="/login" className="text-sm font-semibold text-muted">Sign in</Link>
        </div>
      </header>
      <div className="mx-auto grid max-w-5xl gap-10 px-5 py-10 lg:grid-cols-[1.2fr_0.8fr]">
        <section>
          <img src={`/api/catalogue/poster?titleId=${encodeURIComponent(film.id)}`} alt={`${film.name} poster`} className="mb-8 aspect-[2/3] max-h-[32rem] rounded-2xl border border-line bg-surface object-cover" />
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Bridge Buyer Catalogue</p>
          <h1 className="mt-3 font-display text-4xl font-semibold">{film.name}</h1>
          <p className="mt-3 text-sm text-muted">{[film.language,film.year,film.country_of_origin,film.content_type,film.runtime_minutes?`${film.runtime_minutes} min`:null].filter(Boolean).join(" · ")}</p>
          <p className="mt-3 inline-flex rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">{film.availability_status.replaceAll("_", " ")}</p>
          <p className="mt-6 whitespace-pre-line text-base leading-8 text-muted">{film.synopsis||"Synopsis available to verified buyers."}</p>
          <div className="mt-5 flex flex-wrap gap-2">{film.genres.map(g=><span key={g} className="rounded-full bg-surface px-3 py-1 text-xs text-muted">{g}</span>)}</div>
          <div className="mt-8 rounded-2xl border border-line p-5">
            <h2 className="font-display text-xl font-semibold">Authorized screener</h2>
            <p className="mt-2 text-sm leading-6 text-muted">Screener access is buyer- and title-specific. It never grants master-download permission.</p>
            <button type="button" onClick={checkScreener} className="mt-4 rounded-full border border-line px-4 py-2 text-sm font-semibold">Check screener access</button>
            {screener?<p className="mt-3"><a href={screener.url} target="_blank" rel="noreferrer" className="text-sm font-semibold text-accent underline">Open authorized screener</a></p>:null}
          </div>
        </section>
        <aside className="h-fit rounded-2xl border border-line bg-surface/50 p-6">
          <h2 className="font-display text-2xl font-semibold">Buyer enquiry</h2>
          <p className="mt-2 text-sm leading-6 text-muted">Send a title-specific licensing enquiry. Submission does not approve rights or create access.</p>
          <form onSubmit={submitEnquiry} className="mt-5 space-y-3">
            <input required minLength={2} maxLength={120} value={contactName} onChange={e=>setContactName(e.target.value)} placeholder="Your name" className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm"/>
            <input required minLength={2} maxLength={160} value={companyName} onChange={e=>setCompanyName(e.target.value)} placeholder="Company" className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm"/>
            <input required minLength={2} maxLength={80} value={country} onChange={e=>setCountry(e.target.value)} placeholder="Country" className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm"/>
            <input maxLength={40} value={phone} onChange={e=>setPhone(e.target.value)} placeholder="Phone (optional)" className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm"/>
            <textarea required minLength={10} maxLength={3000} rows={5} value={message} onChange={e=>setMessage(e.target.value)} className="w-full rounded-xl border border-line bg-white p-3 text-sm"/>
            <button type="submit" disabled={submitting} className="w-full rounded-full bg-fg px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">{submitting ? "Submitting…" : "Submit buyer enquiry"}</button>
          </form>
          {status?<p role="status" className="mt-4 text-sm text-muted">{status}</p>:null}
        </aside>
      </div>
      <footer className="border-t border-line bg-surface p-6 text-center text-xs text-muted"><Link to="/films">← Back to Film Catalogue</Link> · Consumer streaming remains on <a href="https://crayonsloop.in/" className="font-semibold">Crayons Loop</a></footer>
    </main>
  );
}
