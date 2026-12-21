import { Button } from "@/components/ui/button";

/**
 * Bridge save/edit pattern (Abijith, 2026-12-19): once a form is saved the
 * Save button disappears, "Saved ✓" shows, and an Edit button reopens the
 * form. While editing, only Save shows. Fields should be disabled when
 * `editing` is false so the saved state is visibly locked.
 */
export function SaveEditActions({
  editing,
  saving,
  saveLabel = "Save",
  onEdit,
  onSave,
  disabled,
  size,
}: {
  editing: boolean;
  saving: boolean;
  saveLabel?: string;
  onEdit: () => void;
  /** Omit inside a <form> to use submit. */
  onSave?: () => void;
  disabled?: boolean;
  size?: "default" | "sm" | "lg";
}) {
  if (!editing) {
    return (
      <span className="inline-flex items-center gap-3">
        <span role="status" className="text-sm font-semibold text-emerald-600">Saved ✓</span>
        <Button type="button" variant="outline" size={size} onClick={onEdit}>
          Edit
        </Button>
      </span>
    );
  }
  return (
    <Button
      type={onSave ? "button" : "submit"}
      size={size}
      disabled={saving || disabled}
      onClick={onSave}
    >
      {saving ? "Saving…" : saveLabel}
    </Button>
  );
}
