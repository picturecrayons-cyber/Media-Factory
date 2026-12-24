import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  browseProductionEquipment,
  cancelMyProductionServiceBooking,
  createProductionServiceBooking,
  getMyProductionServiceBookings,
} from "@/lib/bridge/production-services";
import type { BridgeActor } from "@/lib/bridge/session";

const panel = "rounded-xl border border-line bg-surface p-4";
const field = "min-w-0 rounded-lg border border-line bg-bg px-3 py-2 text-sm";

type Equipment = {
  id: string; category: string; brand: string; model: string; description: string;
  mount: string | null; specifications: string; quantity: number; currency: string;
  rental_rate_paise: number | null; rental_rate_unit: string; provider_name: string;
  has_photo: boolean; photo_url?: string | null;
};
type Booking = {
  id: string; booking_number: string; brand: string; model: string; category: string;
  provider_name: string; shoot_location: string; start_at: string | Date;
  end_at: string | Date; quantity: number; status: string; currency: string;
  quoted_amount_paise: number | null; requested_at: string | Date;
};

function dateLabel(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}
function money(paise: number | null, currency: string) {
  return paise === null ? "Quote required" : new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(paise / 100);
}

export function ProductionServicesMarketplace({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [location, setLocation] = useState("");
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");

  const equipmentQ = useQuery({
    queryKey: ["bridge-production-services-public", category, search],
    queryFn: () => browseProductionEquipment({ data: {
      ...(category ? { category: category as "CAMERA" | "LENS" | "ACCESSORY" | "LIGHTING" | "AUDIO" | "SUPPORT" | "OTHER" } : {}),
      ...(search.trim() ? { search: search.trim() } : {}),
      limit: 60,
    } }),
    retry: 1,
  });
  const bookingsQ = useQuery({
    queryKey: ["bridge-production-services-my-bookings", actor.userId],
    queryFn: () => getMyProductionServiceBookings(),
    retry: 1,
  });
  const refreshBookings = () => qc.invalidateQueries({ queryKey: ["bridge-production-services-my-bookings", actor.userId] });

  const bookingMutation = useMutation({
    mutationFn: (equipmentId: string) => createProductionServiceBooking({ data: {
      equipmentId,
      startAt: new Date(startAt).toISOString(),
      endAt: new Date(endAt).toISOString(),
      quantity: Number(quantity),
      shootLocation: location.trim(),
      customerNote: note.trim(),
    } }),
    onSuccess: async () => {
      setNotice("Booking request sent to the provider. It is not confirmed until the provider confirms it.");
      await refreshBookings();
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not submit the booking request."),
  });
  const cancelMutation = useMutation({
    mutationFn: (bookingId: string) => cancelMyProductionServiceBooking({ data: { bookingId } }),
    onSuccess: async () => { setNotice("Booking request cancelled."); await refreshBookings(); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not cancel this booking."),
  });

  const equipment = (equipmentQ.data ?? []) as Equipment[];
  const bookings = (bookingsQ.data ?? []) as Booking[];

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className={panel}>
        <p className="text-xs font-semibold uppercase tracking-wide text-accent">Crayons Bridge · Production Services Marketplace</p>
        <h2 className="mt-1 text-xl font-semibold">Camera, lens and production equipment</h2>
        <p className="mt-1 text-sm text-muted">Find equipment from authorised service providers. This is separate from the Film Content Marketplace; rental requests do not create film rights or Crayons Loop access.</p>
      </header>

      {notice ? <p role="status" className="rounded-lg border border-line px-3 py-2 text-sm">{notice}</p> : null}

      <section className={panel}>
        <h3 className="font-semibold">Find equipment</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_200px]">
          <input className={field} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search camera, lens, brand or model" />
          <select className={field} value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {["CAMERA", "LENS", "ACCESSORY", "LIGHTING", "AUDIO", "SUPPORT", "OTHER"].map((value) => <option key={value}>{value}</option>)}
          </select>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <input className={field} type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} aria-label="Rental start" />
          <input className={field} type="datetime-local" value={endAt} onChange={(event) => setEndAt(event.target.value)} aria-label="Rental end" />
          <input className={field} type="number" min="1" max="100" value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder="Quantity" />
          <input className={field} value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Shoot / pickup location" />
          <input className={field + " sm:col-span-2"} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Project or shoot details (optional)" />
        </div>
        <p className="mt-2 text-xs text-muted">Select dates, quantity and location before requesting a booking. The provider must accept and confirm it; payment is handled separately.</p>
      </section>

      <section className="grid gap-3 md:grid-cols-2">
        {equipmentQ.isPending ? <p className="text-sm text-muted">Loading available equipment…</p> : null}
        {equipmentQ.isError ? <p role="alert" className="text-sm text-muted">Equipment listings are temporarily unavailable.</p> : null}
        {!equipmentQ.isPending && !equipmentQ.isError && equipment.length === 0 ? <p className="text-sm text-muted">No matching equipment is currently available.</p> : null}
        {equipment.map((item) => (
          <article key={item.id} className={panel}>
            {item.photo_url ? <img src={item.photo_url} alt={`${item.brand} ${item.model}`} className="mb-3 h-36 w-full rounded-lg border border-line object-cover" /> : null}
            <div className="flex items-start justify-between gap-3">
              <div><p className="text-xs font-semibold uppercase tracking-wide text-muted">{item.category}</p><h3 className="mt-1 font-semibold">{item.brand} {item.model}</h3></div>
              <span className="rounded-full border border-line px-2 py-1 text-xs">Available</span>
            </div>
            {item.description ? <p className="mt-2 text-sm text-muted">{item.description}</p> : null}
            <p className="mt-2 text-xs text-muted">{item.mount ? "Mount: " + item.mount + " · " : ""}Quantity listed: {item.quantity}</p>
            <div className="mt-3 flex items-center justify-between gap-3">
              <div><p className="font-semibold">{money(item.rental_rate_paise, item.currency)}</p><p className="text-xs text-muted">{item.rental_rate_unit === "CUSTOM_QUOTE" ? "Custom quote" : "Per " + item.rental_rate_unit.toLowerCase()}</p></div>
              <button type="button" className="rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accent-fg disabled:opacity-50" disabled={!startAt || !endAt || !location.trim() || Number(quantity) < 1 || bookingMutation.isPending} onClick={() => bookingMutation.mutate(item.id)}>Request booking</button>
            </div>
            <p className="mt-2 text-xs text-muted">Provider: {item.provider_name}</p>
          </article>
        ))}
      </section>

      <section className={panel}>
        <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">My rental requests</h3><button type="button" className="text-sm underline" onClick={() => void bookingsQ.refetch()}>Refresh</button></div>
        {bookingsQ.isPending ? <p className="mt-3 text-sm text-muted">Loading your bookings…</p> : bookingsQ.isError ? <p className="mt-3 text-sm text-muted">Your booking history is temporarily unavailable.</p> : bookings.length === 0 ? <p className="mt-3 text-sm text-muted">You have not requested any equipment yet.</p> : (
          <div className="mt-3 divide-y divide-line">
            {bookings.map((booking) => (
              <article key={booking.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0"><p className="font-medium">{booking.brand} {booking.model} · {booking.booking_number}</p><p className="text-xs text-muted">{booking.provider_name} · {booking.shoot_location}</p><p className="text-xs text-muted">{dateLabel(booking.start_at)} – {dateLabel(booking.end_at)} · Qty {booking.quantity}</p><p className="text-xs text-muted">Quote: {money(booking.quoted_amount_paise, booking.currency)} · Payment status is separate</p></div>
                <div className="flex items-center gap-2"><span className="rounded-full border border-line px-2 py-1 text-xs">{booking.status}</span>{["REQUESTED", "ACCEPTED"].includes(booking.status) ? <button type="button" className="rounded-lg border border-line px-3 py-2 text-xs font-semibold" disabled={cancelMutation.isPending} onClick={() => cancelMutation.mutate(booking.id)}>Cancel</button> : null}</div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
