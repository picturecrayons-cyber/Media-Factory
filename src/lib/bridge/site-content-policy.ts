import { z } from "zod";

export const homepageSlideSchema = z.object({
  imageUrl: z.string().trim().url().max(2048).refine((value) => value.startsWith("https://"), "Use a secure HTTPS image URL"),
  alt: z.string().trim().min(5).max(160),
  caption: z.string().trim().max(120),
});
export const homepageSlidesSchema = z.array(homepageSlideSchema).max(5);

export function canManageHomepageCarousel(actor: { internalRole: string | null }) {
  return actor.internalRole === "super_admin";
}
