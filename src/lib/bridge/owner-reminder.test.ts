import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOwnerReminder,
  normalizeWhatsAppPhone,
  whatsAppReminderUrl,
} from "./owner-reminder.ts";

test("sign-agreement mail and WhatsApp copy carry the dashboard link", () => {
  const r = buildOwnerReminder({
    titleName: "Malayalakkara Residency",
    ownerName: "K M Mathew Kuttampuzha",
    action: "sign-agreement",
    url: "https://bridge.crayonspictures.in/title/x?tab=licensing",
  });
  assert.match(r.subject, /Malayalakkara Residency/);
  assert.match(r.text, /Accept & sign/);
  assert.match(r.whatsappText, /bridge\.crayonspictures\.in\/title\/x/);
});

test("missing documents listed for the documents action", () => {
  const r = buildOwnerReminder({
    titleName: "Film",
    action: "upload-documents",
    url: "https://example.test",
    missing: ["ownership / chain-of-title document"],
  });
  assert.match(r.text, /chain-of-title/);
});

test("Indian numbers normalize for wa.me, junk rejected", () => {
  assert.equal(normalizeWhatsAppPhone("98765 43210"), "919876543210");
  assert.equal(normalizeWhatsAppPhone("+91 98765-43210"), "919876543210");
  assert.equal(normalizeWhatsAppPhone("123"), null);
  assert.equal(normalizeWhatsAppPhone(null), null);
  assert.equal(
    whatsAppReminderUrl("9876543210", "hi there"),
    "https://wa.me/919876543210?text=hi%20there",
  );
  assert.equal(whatsAppReminderUrl(null, "hi"), null);
});
