import { createFileRoute, Navigate } from "@tanstack/react-router";

// Legacy dashboard URL retained for existing bookmarks.
// /admin is the single canonical Super Admin control plane.
export const Route = createFileRoute("/dashboard")({
  component: () => <Navigate to="/admin" replace />,
});
