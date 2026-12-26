import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BridgeActor } from "@/lib/bridge/session";
import {
  assignProductionServiceBooking,
  confirmProductionEquipmentPhotoUpload,
  createProductionEquipment,
  getMyProductionEquipment,
  getProductionServicesProviderContext,
  getProviderProductionServiceBookings,
  grantProductionServiceProviderRole,
  requestProductionEquipmentPhotoUpload,
  requestProductionServicesProviderApproval,
  revokeProductionServiceProviderRole,
  transitionProductionServiceBooking,
  updateProductionEquipment,
} from "@/lib/bridge/production-services";

type EquipmentStatus = "AVAILABLE" | "MAINTENANCE" | "UNAVAILABLE";
type EquipmentRow = {
  id: string;
  category: string;
  brand: string;
  model: string;
  description: string;
  mount: string | null;
  specifications: string;
  quantity: number;
  currency: string;
  rental_rate_paise: number | null;
  rental_rate_unit: string;
  listing_status: string;
  operational_status: EquipmentStatus;
  photo_url?: string | null;
};
type BookingRow = {
  id: string;
  booking_number: string;
  brand: string;
  model: string;
  shoot_location: string;
  start_at: string | Date;
  end_at: string | Date;
  quantity: number;
  status: string;
  customer_account_type: string;
  can_decide: boolean;
  can_fulfill: boolean;
};

const panel = "rounded-xl border border-line bg-surface p-4";
const field = "min-w-0 rounded-lg border border-line bg-bg px-3 py-2 text-sm";

function dateLabel(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

export function ProductionServicesDesk({ actor }: { actor: BridgeActor }) {
  const queryClient = useQueryClient();
  const [category, setCategory] = useState("CAMERA");
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [rate, setRate] = useState("");
  const [rateUnit, setRateUnit] = useState<"DAY" | "HOUR" | "WEEK" | "CUSTOM_QUOTE">("DAY");
  const [staffUserId, setStaffUserId] = useState("");
  const [bookingAssigneeUserId, setBookingAssigneeUserId] = useState("");
  const [staffRole, setStaffRole] = useState<"EQUIPMENT_MANAGER" | "DIT_OPERATOR" | "STAFF">("EQUIPMENT_MANAGER");
  const [notice, setNotice] = useState("");

  const providerContextQ = useQuery({
    queryKey: ["bridge-production-services-context", actor.userId],
    queryFn: () => getProductionServicesProviderContext(),
    retry: 1,
  });
  const providerContext = providerContextQ.data;
  const equipmentQ = useQuery({
    queryKey: ["bridge-production-services-equipment", actor.userId],
    queryFn: () => getMyProductionEquipment(),
    retry: 1,
  });
  const bookingsQ = useQuery({
    queryKey: ["bridge-production-services-provider-bookings", actor.userId],
    queryFn: () => getProviderProductionServiceBookings(),
    retry: 1,
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["bridge-production-services-equipment", actor.userId] }),
      queryClient.invalidateQueries({ queryKey: ["bridge-production-services-provider-bookings", actor.userId] }),
    ]);
  };

  const createMutation = useMutation({
    mutationFn: () => createProductionEquipment({ data: {
      category: category as "CAMERA" | "LENS" | "ACCESSORY" | "LIGHTING" | "AUDIO" | "SUPPORT" | "OTHER",
      brand, model, quantity: Number(quantity), currency: "INR",
      rentalRatePaise: rate.trim() ? Math.round(Number(rate) * 100) : null,
      rentalRateUnit: rateUnit,
      description: "", mount: null, specifications: {},
    } }),
    onSuccess: async () => {
      setBrand(""); setModel(""); setQuantity("1"); setRate("");
      setNotice("Equipment saved as DRAFT. Review its details before publishing.");
      await refresh();
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not save equipment."),
  });

  const availabilityMutation = useMutation({
    mutationFn: (item: EquipmentRow) => updateProductionEquipment({ data: {
      equipmentId: item.id,
      category: item.category as "CAMERA" | "LENS" | "ACCESSORY" | "LIGHTING" | "AUDIO" | "SUPPORT" | "OTHER",
      brand: item.brand, model: item.model, description: item.description,
      mount: item.mount, specifications: JSON.parse(item.specifications || "{}") as Record<string, unknown>,
      quantity: item.quantity, currency: item.currency,
      rentalRatePaise: item.rental_rate_paise, rentalRateUnit: item.rental_rate_unit as "HOUR" | "DAY" | "WEEK" | "CUSTOM_QUOTE",
      listingStatus: item.listing_status as "DRAFT" | "PUBLISHED" | "UNLISTED" | "RETIRED",
      operationalStatus: item.operational_status === "AVAILABLE" ? "MAINTENANCE" : "AVAILABLE",
    } }),
    onSuccess: refresh,
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not update availability."),
  });

  const listingMutation = useMutation({
    mutationFn: ({ item, listingStatus }: { item: EquipmentRow; listingStatus: "PUBLISHED" | "UNLISTED" }) => updateProductionEquipment({ data: {
      equipmentId: item.id,
      category: item.category as "CAMERA" | "LENS" | "ACCESSORY" | "LIGHTING" | "AUDIO" | "SUPPORT" | "OTHER",
      brand: item.brand, model: item.model, description: item.description,
      mount: item.mount, specifications: JSON.parse(item.specifications || "{}") as Record<string, unknown>,
      quantity: item.quantity, currency: item.currency,
      rentalRatePaise: item.rental_rate_paise, rentalRateUnit: item.rental_rate_unit as "HOUR" | "DAY" | "WEEK" | "CUSTOM_QUOTE",
      listingStatus, operationalStatus: item.operational_status,
    } }),
    onSuccess: async () => { setNotice("Equipment listing status updated."); await refresh(); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not update listing status."),
  });

  const photoMutation = useMutation({
    mutationFn: async ({ equipmentId, file }: { equipmentId: string; file: File }) => {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Choose a JPG, PNG or WebP photo.");
      if (file.size < 1 || file.size > 15 * 1024 * 1024) throw new Error("Equipment photos must be 15 MB or smaller.");
      const signed = await requestProductionEquipmentPhotoUpload({ data: {
        equipmentId, filename: file.name, contentType: file.type as "image/jpeg" | "image/png" | "image/webp", byteSize: file.size,
      } });
      const response = await fetch(signed.url, {
        method: "PUT", headers: { "content-type": file.type }, body: file, redirect: "error",
      });
      if (!response.ok) throw new Error(`Photo upload failed (${response.status}).`);
      return confirmProductionEquipmentPhotoUpload({ data: {
        equipmentId, objectKey: signed.objectKey,
        contentType: file.type as "image/jpeg" | "image/png" | "image/webp", byteSize: file.size,
      } });
    },
    onSuccess: async () => { setNotice("Equipment photo uploaded and verified."); await refresh(); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not upload equipment photo."),
  });

  const bookingMutation = useMutation({
    mutationFn: ({ bookingId, action }: { bookingId: string; action: "ACCEPT" | "REJECT" | "CONFIRM" | "READY_FOR_PICKUP" | "HAND_OVER" | "MARK_RETURN_PENDING" | "MARK_RETURNED" | "COMPLETE" }) =>
      transitionProductionServiceBooking({ data: { bookingId, action, providerNote: "" } }),
    onSuccess: async () => { setNotice("Booking updated."); await refresh(); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not update booking."),
  });

  const assignmentMutation = useMutation({
    mutationFn: (bookingId: string) => assignProductionServiceBooking({ data: { bookingId, userId: bookingAssigneeUserId.trim() } }),
    onSuccess: async () => { setBookingAssigneeUserId(""); setNotice("Booking assigned to the selected Studio staff member."); await refresh(); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not assign this booking."),
  });

  const approvalRequestMutation = useMutation({
    mutationFn: () => requestProductionServicesProviderApproval({ data: { reason: "Studio requests Crayons Bridge Production Services provider verification." } }),
    onSuccess: async (result) => {
      setNotice(`Provider approval status: ${result.status}.`);
      await queryClient.invalidateQueries({ queryKey: ["bridge-production-services-context", actor.userId] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not submit provider approval request."),
  });

  const grantMutation = useMutation({
    mutationFn: () => grantProductionServiceProviderRole({ data: { userId: staffUserId.trim(), role: staffRole } }),
    onSuccess: () => { setStaffUserId(""); setNotice("Provider role granted."); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not grant provider role."),
  });
  const revokeMutation = useMutation({
    mutationFn: () => revokeProductionServiceProviderRole({ data: { userId: staffUserId.trim(), role: staffRole } }),
    onSuccess: () => { setStaffUserId(""); setNotice("Provider role revoked."); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not revoke provider role."),
  });

  const bookings = useMemo(() => (bookingsQ.data ?? []) as BookingRow[], [bookingsQ.data]);
  const equipment = (equipmentQ.data ?? []) as EquipmentRow[];

  function actionsFor(booking: BookingRow) {
    if (!booking.can_decide && !booking.can_fulfill) return [];
    if (!booking.can_decide && ["REQUESTED", "ACCEPTED"].includes(booking.status)) return [];
    if (booking.status === "REQUESTED") return [{ label: "Accept", action: "ACCEPT" as const }, { label: "Reject", action: "REJECT" as const }];
    if (booking.status === "ACCEPTED") return [{ label: "Confirm", action: "CONFIRM" as const }];
    if (booking.status === "CONFIRMED") return [{ label: "Ready for pickup", action: "READY_FOR_PICKUP" as const }];
    if (booking.status === "READY_FOR_PICKUP") return [{ label: "Hand over", action: "HAND_OVER" as const }];
    if (booking.status === "HANDED_OVER") return [{ label: "Return pending", action: "MARK_RETURN_PENDING" as const }];
    if (booking.status === "RETURN_PENDING") return [{ label: "Mark returned", action: "MARK_RETURNED" as const }];
    if (booking.status === "RETURNED") return [{ label: "Complete", action: "COMPLETE" as const }];
    return [];
  }

  return (
    <div className="space-y-5">
      <div className={panel}>
        <p className="text-xs font-semibold uppercase tracking-wide text-accent">Crayons Bridge · Production Services</p>
        <h3 className="mt-1 text-lg font-semibold">Equipment and rental operations</h3>
        <p className="mt-1 text-sm text-muted">This desk is separate from the Film Content Marketplace. Equipment listings and rental bookings do not grant film rights or publish titles to Crayons Loop.</p>
      </div>

      {notice ? <p role="status" className="rounded-lg border border-line px-3 py-2 text-sm">{notice}</p> : null}

      {providerContextQ.isPending ? <p className="text-sm text-muted">Checking provider permissions…</p> : null}
      {providerContextQ.isError ? <p role="alert" className="text-sm text-muted">This Studio account has not been granted Production Services provider access.</p> : null}
      {providerContext ? <section className={panel}>
        <h3 className="font-semibold">Crayons Bridge provider verification</h3>
        <p className="mt-1 text-sm text-muted">Approval status: <strong>{providerContext.providerApprovalStatus ?? "NOT_SUBMITTED"}</strong>. Public listings and new rental bookings stay disabled until Crayons Bridge Super Admin approval.</p>
        {["NOT_SUBMITTED", "REJECTED", "SUSPENDED"].includes(providerContext.providerApprovalStatus ?? "NOT_SUBMITTED") ? (
          <button type="button" className="mt-3 rounded-lg border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50"
            disabled={approvalRequestMutation.isPending}
            onClick={() => approvalRequestMutation.mutate()}>
            {approvalRequestMutation.isPending ? "Submitting…" : "Request / renew provider approval"}
          </button>
        ) : null}
      </section> : null}

      {providerContext?.canManageInventory ? <section className={panel}>
        <h3 className="font-semibold">Add camera, lens or equipment</h3>
        <p className="mt-1 text-sm text-muted">New items are saved as DRAFT. Only the Studio Owner/Admin can create listings.</p>
        <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); createMutation.mutate(); }}>
          <select className={field} value={category} onChange={(event) => setCategory(event.target.value)}>
            {["CAMERA", "LENS", "ACCESSORY", "LIGHTING", "AUDIO", "SUPPORT", "OTHER"].map((value) => <option key={value}>{value}</option>)}
          </select>
          <input className={field} value={brand} onChange={(event) => setBrand(event.target.value)} placeholder="Brand" required />
          <input className={field} value={model} onChange={(event) => setModel(event.target.value)} placeholder="Model" required />
          <input className={field} type="number" min="1" max="10000" value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder="Quantity" required />
          <input className={field} type="number" min="0" step="0.01" value={rate} onChange={(event) => setRate(event.target.value)} placeholder="Rental rate (₹)" />
          <select className={field} value={rateUnit} onChange={(event) => setRateUnit(event.target.value as typeof rateUnit)}>
            <option value="HOUR">Per hour</option><option value="DAY">Per day</option><option value="WEEK">Per week</option><option value="CUSTOM_QUOTE">Custom quote</option>
          </select>
          <button className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-fg disabled:opacity-50 sm:col-span-2" disabled={createMutation.isPending || !brand.trim() || !model.trim()}>
            {createMutation.isPending ? "Saving…" : "Save equipment as draft"}
          </button>
        </form>
      </section> : null}

      {providerContext?.canViewInventory ? <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Your equipment inventory</h3>
          <button type="button" className="text-sm underline" onClick={() => void equipmentQ.refetch()}>Refresh</button>
        </div>
        {equipmentQ.isPending ? <p className="mt-3 text-sm text-muted">Loading inventory…</p> : equipmentQ.isError ? <p className="mt-3 text-sm text-muted">Inventory access is unavailable for this account or organisation.</p> : equipment.length === 0 ? <p className="mt-3 text-sm text-muted">No equipment has been added yet.</p> : (
          <div className="mt-3 divide-y divide-line">
            {equipment.map((item) => (
              <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  {item.photo_url ? <img src={item.photo_url} alt={`${item.brand} ${item.model}`} className="mb-2 h-20 w-28 rounded-lg border border-line object-cover" /> : null}
                  <p className="font-medium">{item.brand} {item.model}</p>
                  <p className="text-xs text-muted">{item.category} · Qty {item.quantity} · {item.listing_status} · {item.operational_status}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {providerContext?.canManageInventory ? (
                    <label className="cursor-pointer rounded-lg border border-line px-3 py-2 text-xs font-semibold">
                      Add photo
                      <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" disabled={photoMutation.isPending} onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) photoMutation.mutate({ equipmentId: item.id, file });
                        event.currentTarget.value = "";
                      }} />
                    </label>
                  ) : null}
                  {providerContext?.canManageInventory && ["DRAFT", "UNLISTED"].includes(item.listing_status) ? (
                    <button type="button" className="rounded-lg border border-line px-3 py-2 text-xs font-semibold" disabled={listingMutation.isPending} onClick={() => listingMutation.mutate({ item, listingStatus: "PUBLISHED" })}>Publish listing</button>
                  ) : null}
                  {providerContext?.canManageInventory && item.listing_status === "PUBLISHED" ? (
                    <button type="button" className="rounded-lg border border-line px-3 py-2 text-xs font-semibold" disabled={listingMutation.isPending} onClick={() => listingMutation.mutate({ item, listingStatus: "UNLISTED" })}>Unlist</button>
                  ) : null}
                  <button type="button" className="rounded-lg border border-line px-3 py-2 text-xs font-semibold" disabled={availabilityMutation.isPending} onClick={() => availabilityMutation.mutate(item)}>
                    {item.operational_status === "AVAILABLE" ? "Set maintenance" : "Mark available"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section> : null}

      {providerContext?.canViewBookings ? <section className={panel}>
        <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Rental leads and bookings</h3><button type="button" className="text-sm underline" onClick={() => void bookingsQ.refetch()}>Refresh</button></div>
        {bookingsQ.isPending ? <p className="mt-3 text-sm text-muted">Loading bookings…</p> : bookingsQ.isError ? <p className="mt-3 text-sm text-muted">Booking access is unavailable for this account or organisation.</p> : bookings.length === 0 ? <p className="mt-3 text-sm text-muted">No rental requests yet.</p> : (
          <div className="mt-3 divide-y divide-line">
            {bookings.map((booking) => (
              <article key={booking.id} className="py-3">
                <div className="flex flex-wrap justify-between gap-2">
                  <div><p className="font-medium">{booking.brand} {booking.model} · {booking.booking_number}</p><p className="text-xs text-muted">{booking.shoot_location} · Qty {booking.quantity}</p><p className="text-xs text-muted">{dateLabel(booking.start_at)} – {dateLabel(booking.end_at)}</p></div>
                  <span className="h-fit rounded-full border border-line px-2 py-1 text-xs">{booking.status}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {providerContext?.canManageTeam ? (
                    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); assignmentMutation.mutate(booking.id); }}>
                      <input className={field} value={bookingAssigneeUserId} onChange={(event) => setBookingAssigneeUserId(event.target.value)} placeholder="Assign to Studio member user ID" aria-label="Assigned Studio member user ID" />
                      <button className="rounded-lg border border-line px-3 py-2 text-xs font-semibold" disabled={assignmentMutation.isPending || !bookingAssigneeUserId.trim()}>Assign booking</button>
                    </form>
                  ) : null}
                  {actionsFor(booking).map(({ label, action }) => <button key={action} type="button" className="rounded-lg border border-line px-3 py-2 text-xs font-semibold" disabled={bookingMutation.isPending} onClick={() => bookingMutation.mutate({ bookingId: booking.id, action })}>{label}</button>)}
                </div>
              </article>
            ))}
          </div>
        )}
      </section> : null}

      {providerContext?.canManageTeam ? <section className={panel}>
        <h3 className="font-semibold">Team access</h3>
        <p className="mt-1 text-sm text-muted">Grant only to an existing active member of this Studio. Owner/Admin permissions are enforced again on the server.</p>
        <form className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto]" onSubmit={(event) => { event.preventDefault(); grantMutation.mutate(); }}>
          <input className={field} value={staffUserId} onChange={(event) => setStaffUserId(event.target.value)} placeholder="Studio member user ID" required />
          <select className={field} value={staffRole} onChange={(event) => setStaffRole(event.target.value as typeof staffRole)}>
            <option value="EQUIPMENT_MANAGER">Equipment Manager</option>{providerContext?.providerRole === "OWNER" ? <option value="DIT_OPERATOR">DIT Operator</option> : null}<option value="STAFF">Staff</option>
          </select>
          <button className="rounded-lg border border-line px-3 py-2 text-xs font-semibold" disabled={grantMutation.isPending}>Grant</button>
          <button type="button" className="rounded-lg border border-line px-3 py-2 text-xs font-semibold" disabled={revokeMutation.isPending || !staffUserId.trim()} onClick={() => revokeMutation.mutate()}>Revoke</button>
        </form>
      </section> : null}
    </div>
  );
}
