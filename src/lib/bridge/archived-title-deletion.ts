export type DeletionObjectRef = { key: string; bucket: string | null };

/** Split candidate storage objects into exclusive (safe to delete with the
 * archived test titles) and shared (referenced outside the deletion set,
 * always preserved). Same key in any bucket counts as shared — conservative
 * on purpose: a preserved orphan is recoverable, a deleted shared master
 * is not. */
export function classifyDeletionObjects(
  candidates: DeletionObjectRef[],
  referencedOutsideKeys: Iterable<string>,
): { exclusive: DeletionObjectRef[]; shared: DeletionObjectRef[] } {
  const outside = new Set([...referencedOutsideKeys].map((k) => k.trim()).filter(Boolean));
  const seen = new Set<string>();
  const exclusive: DeletionObjectRef[] = [];
  const shared: DeletionObjectRef[] = [];
  for (const ref of candidates) {
    const key = ref.key?.trim();
    if (!key) continue;
    const bucket = ref.bucket?.trim() || null;
    const id = `${bucket ?? ""}\n${key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    (outside.has(key) ? shared : exclusive).push({ key, bucket });
  }
  return { exclusive, shared };
}
