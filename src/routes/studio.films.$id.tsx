import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/studio/films/$id")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/title/$id", params: { id: params.id } });
  },
});
