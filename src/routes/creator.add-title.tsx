import { createFileRoute } from "@tanstack/react-router";
import { CreatorWorkspacePage } from "@/components/bridge/creator-workspace";

export const Route = createFileRoute("/creator/add-title")({
  component: () => <CreatorWorkspacePage section="add-title" />,
});
