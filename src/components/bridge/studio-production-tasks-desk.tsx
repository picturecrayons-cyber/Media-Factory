import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createProductionTask, listProductionTasks, updateProductionTaskStatus } from "@/lib/bridge/production-tasks";
import { listStudioMembers } from "@/lib/bridge/studio-members";
import { getDitWorkspace } from "@/lib/bridge/dit-agent";

export function StudioProductionTasksDesk({ actor }: { actor: { userId: string; organizationId?: string | null } }) {
  const queryClient = useQueryClient();
  const [titleId, setTitleId] = useState("");
  const [assignedUserId, setAssignedUserId] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [description, setDescription] = useState("");
  const tasksQ = useQuery({ queryKey: ["bridge-production-tasks", actor.userId], queryFn: () => listProductionTasks() });
  const membersQ = useQuery({ queryKey: ["bridge-studio-members", actor.organizationId], queryFn: () => listStudioMembers(), retry: false });
  const ditQ = useQuery({ queryKey: ["bridge-dit-workspace", actor.userId, actor.organizationId], queryFn: () => getDitWorkspace(), enabled: Boolean(membersQ.data?.members.length), retry: false });
  const refresh = async () => queryClient.invalidateQueries({ queryKey: ["bridge-production-tasks", actor.userId] });
  const createQ = useMutation({
    mutationFn: () => createProductionTask({ data: { titleId, assignedUserId, taskTitle, description } }),
    onSuccess: async () => { setTaskTitle(""); setDescription(""); await refresh(); },
  });
  const statusQ = useMutation({
    mutationFn: (args: { taskId: string; status: "TODO" | "IN_PROGRESS" | "BLOCKED" | "DONE" }) => updateProductionTaskStatus({ data: args }),
    onSuccess: refresh,
  });
  const producers = membersQ.data?.members.filter((member) => member.membershipRole === "producer" && member.status === "active") ?? [];
  const titles = ditQ.data?.titles ?? [];
  const tasks = tasksQ.data?.tasks ?? [];
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div><h3 className="font-display text-xl font-semibold">Assigned production tasks</h3><p className="mt-1 text-sm text-muted">Owners and Admins assign tasks to active Producers in this Studio. Producers can view and update only their own assigned tasks.</p></div>
      {membersQ.data ? <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm"><span className="font-medium">Finished film</span><select className="h-11 w-full rounded-lg border border-line bg-bg px-3" value={titleId} onChange={(event) => setTitleId(event.target.value)}><option value="">Select a film</option>{titles.map((title) => <option key={title.id} value={title.id}>{title.name}</option>)}</select></label>
        <label className="space-y-1 text-sm"><span className="font-medium">Assign Producer</span><select className="h-11 w-full rounded-lg border border-line bg-bg px-3" value={assignedUserId} onChange={(event) => setAssignedUserId(event.target.value)}><option value="">Select an active Producer</option>{producers.map((member) => <option key={member.userId} value={member.userId}>{member.displayName}</option>)}</select></label>
        <label className="space-y-1 text-sm sm:col-span-2"><span className="font-medium">Task</span><input className="h-11 w-full rounded-lg border border-line bg-bg px-3" value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} placeholder="Production task title" /></label>
        <label className="space-y-1 text-sm sm:col-span-2"><span className="font-medium">Description</span><textarea className="min-h-20 w-full rounded-lg border border-line bg-bg p-3" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Task details and expected outcome (minimum 10 characters)" /></label>
        <button className="w-fit rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50" disabled={!titleId || !assignedUserId || taskTitle.trim().length < 3 || description.trim().length < 10 || createQ.isPending} onClick={() => createQ.mutate()}>Assign task</button>
      </div> : null}
      {createQ.error ? <p role="alert" className="text-sm text-red-600">{createQ.error.message}</p> : null}
      {tasksQ.isError ? <p role="alert" className="text-sm text-red-600">Assigned tasks could not be loaded.</p> : null}
      <div className="space-y-2">
        {tasks.map((task) => <article key={task.id} className="rounded-xl border border-line p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><strong>{task.taskTitle}</strong><span className="text-xs text-muted">{task.status.replaceAll("_", " ")}</span></div>
          <p className="mt-1 text-xs text-muted">{task.titleName}</p><p className="mt-2 whitespace-pre-wrap text-sm">{task.description}</p>
          <label className="mt-3 flex items-center gap-2 text-xs text-muted">Update status
            <select className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" value={task.status} onChange={(event) => statusQ.mutate({ taskId: task.id, status: event.target.value as "TODO" | "IN_PROGRESS" | "BLOCKED" | "DONE" })}>
              <option value="TODO">To do</option><option value="IN_PROGRESS">In progress</option><option value="BLOCKED">Blocked</option><option value="DONE">Done</option>
            </select>
          </label>
        </article>)}
        {!tasksQ.isPending && !tasksQ.isError && !tasks.length ? <p className="text-sm text-muted">No production tasks are assigned to this identity.</p> : null}
      </div>
      {statusQ.error ? <p role="alert" className="text-sm text-red-600">{statusQ.error.message}</p> : null}
    </section>
  );
}
