import { describe, expect, it } from "vitest";
import {
  buildOwnerReminder,
  normalizeWhatsAppPhone,
  whatsAppReminderUrl,
} from "./owner-reminder";

describe("owner reminder", () => {
  it("builds sign-agreement mail and WhatsApp copy with the dashboard link", () => {
    const r = buildOwnerReminder({
      titleName: "Malayalakkara Residency",
      ownerName: "K M Mathew Kuttampuzha",
      action: "sign-agreement",
      url: "https://bridge.crayonspictures.in/title/x?tab=licensing",
    });
    expect(r.subject).toContain("Malayalakkara Residency");
    expect(r.text).toContain("Accept & sign");
    expect(r.whatsappText).toContain("https://bridge.crayonspictures.in/title/x?tab=licensing");
  });

  it("lists missing documents only for the documents action", () => {
    const r = buildOwnerReminder({
      titleName: "Film",
      action: "upload-documents",
      url: "https://example.test",
      missing: ["ownership / chain-of-title document"],
    });
    expect(r.text).toContain("chain-of-title");
  });

  it("normalizes Indian numbers for wa.me and rejects junk", () => {
    expect(normalizeWhatsAppPhone("98765 43210")).toBe("919876543210");
    expect(normalizeWhatsAppPhone("+91 98765-43210")).toBe("919876543210");
    expect(normalizeWhatsAppPhone("123")).toBeNull();
    expect(normalizeWhatsAppPhone(null)).toBeNull();
    expect(whatsAppReminderUrl("9876543210", "hi there")).toBe(
      "https://wa.me/919876543210?text=hi%20there",
    );
    expect(whatsAppReminderUrl(null, "hi")).toBeNull();
  });
});
