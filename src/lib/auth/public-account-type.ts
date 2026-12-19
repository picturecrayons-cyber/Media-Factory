export type PublicAccountType = "independent_creator" | "studio" | "buyer" | "investor";

/** Maps the four public account choices. Internal staff roles are never public signup roles. */
export function publicAccountTypeFrom(value: unknown): PublicAccountType | null {
  if (value === "independent_creator" || value === "creator") return "independent_creator";
  if (value === "studio") return "studio";
  if (value === "buyer") return "buyer";
  if (value === "investor") return "investor";
  return null;
}
