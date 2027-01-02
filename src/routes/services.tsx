import { createFileRoute } from "@tanstack/react-router";
import { ServicesPageContent } from "@/components/bridge/services-page-content";

export const Route = createFileRoute("/services")({
  head: () => ({ meta: [
    { title: "Services | Crayons Bridge" },
    { name: "description", content: "Story and concept submissions, finished film submission, scoped media services, and reviewed buyer and investor access from Crayons Bridge." },
  ] }),
  component: ServicesPageContent,
});
