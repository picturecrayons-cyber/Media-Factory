import assert from "node:assert/strict";
import test from "node:test";
import { canManageHomepageCarousel, homepageSlideSchema } from "./site-content-policy.ts";

test("accepts secure HTTPS carousel references with meaningful alt text", () => {
  assert.equal(homepageSlideSchema.safeParse({
    imageUrl: "https://media.example.com/bridge/home.jpg",
    alt: "Crayons Bridge production workspace",
    caption: "From rights to audience",
  }).success, true);
});

test("rejects non-HTTPS carousel image references", () => {
  assert.equal(homepageSlideSchema.safeParse({
    imageUrl: "http://media.example.com/home.jpg",
    alt: "Crayons Bridge homepage",
    caption: "",
  }).success, false);
});

test("rejects missing or too-short alternative text", () => {
  assert.equal(homepageSlideSchema.safeParse({
    imageUrl: "https://media.example.com/home.jpg",
    alt: "Home",
    caption: "",
  }).success, false);
});

test("rejects malformed image URLs and captions over the configured limit", () => {
  assert.equal(homepageSlideSchema.safeParse({
    imageUrl: "not-a-url",
    alt: "Crayons Bridge homepage",
    caption: "",
  }).success, false);
  assert.equal(homepageSlideSchema.safeParse({
    imageUrl: "https://media.example.com/home.jpg",
    alt: "Crayons Bridge homepage",
    caption: "x".repeat(121),
  }).success, false);
});

test("only a verified Super Admin role is eligible to manage the homepage carousel", () => {
  assert.equal(canManageHomepageCarousel({ internalRole: "super_admin" }), true);
  assert.equal(canManageHomepageCarousel({ internalRole: "admin" }), false);
  assert.equal(canManageHomepageCarousel({ internalRole: "legal_reviewer" }), false);
  assert.equal(canManageHomepageCarousel({ internalRole: null }), false);
});
