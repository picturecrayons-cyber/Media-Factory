import assert from "node:assert/strict";
import test from "node:test";
import { homepageSlideSchema } from "./site-content";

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
