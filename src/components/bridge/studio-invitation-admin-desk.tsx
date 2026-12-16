import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createStudioOrganizationInvite,
  listStudioOrganizationsForAdmin,
} from "@/lib/bridge/studio-members";

type StudioRole = "admin" | "producer" | "finance" | "project_member" | "read_only" | "dit" | "member";

export function StudioInvitationAdminDesk() {
  const queryClient = useQueryClient();
  const [organizationId, setOrganizationId] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StudioRole>("project_member");
  const [message, setMessage] = useState<string | null>(null);

  const organizations = useQuery({
    queryKey: ["admin-studio-organizations"],
    queryFn: () => listStudioOrganizationsForAdmin(),
    retry: 1,
  });
  const invite = useMutation({
    mutationFn: () => createStudioOrganizationInvite({ data: { organizationId, email, role } }),
    onSuccess: async () => {
      setEmail("");
      setMessage("Invitation email sent. Studio access remains inactive until the invited user signs in with that email and accepts.");
      await queryClient.invalidateQueries({ queryKey: ["admin-studio-organizations"] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Studio invitation could not be sent."),
  });

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Private Super Admin control</p>
        <h3 className="mt-1 font-display text-xl font-semibold">Invite a Studio user</h3>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Create an email-bound, single-use invitation for an existing active Studio organization.
          The recipient must verify the invited email and accept before membership becomes active.
          This desk does not grant internal roles, Legal authority, title approval, or Loop publication.
        </p>
      </div>

      {organizations.isLoading ? <p className="text-sm text-muted">Loading active Studio organizations…</p> : null}
      {organizations.isError ? <p role="alert" className="text-sm text-muted">Studio organizations could not be loaded.</p> : null}

      {!organizations.isLoading && !organizations.isError ? (
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            setMessage(null);
            invite.mutate();
          }}
        >
          <label className="block text-xs font-medium text-muted sm:col-span-2">
            Studio / Organization
            <select
              required
              value={organizationId}
              onChange={(event) => setOrganizationId(event.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg"
            >
              <option value="">Select an active Studio</option>
              {(organizations.data ?? []).map((organization) => (
                <option key={organization.id} value={organization.id}>{organization.legal_name}</option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-muted">
            Recipient email
            <input
              type="email"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="studio.member@company.com"
              className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg"
            />
          </label>
          <label className="block text-xs font-medium text-muted">
            Studio role
            <select
              value={role}
              onChange={(event) => setRole(event.target.value as StudioRole)}
              className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg"
            >
              <option value="admin">Admin</option>
              <option value="producer">Producer</option>
              <option value="finance">Finance</option>
              <option value="project_member">Project Member</option>
              <option value="read_only">Read-only</option>
              <option value="dit">DIT</option>
              <option value="member">Legacy Member</option>
            </select>
          </label>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={invite.isPending || !organizationId || !email.trim()}
              className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              {invite.isPending ? "Sending invitation…" : "Send Studio invitation"}
            </button>
          </div>
        </form>
      ) : null}

      {message ? <p role="status" className="rounded-lg border border-line bg-elevated p-3 text-sm">{message}</p> : null}
      <p className="text-xs text-muted">Invitation expires after seven days and can be accepted once. An existing account from another organization is rejected.</p>
    </section>
  );
}
