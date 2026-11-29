import assert from "node:assert/strict";
import test from "node:test";
import { getAuthAvatarUrl, getAuthDisplayName } from "./auth-display.ts";

test("prefers full_name and avatar_url, with Google metadata fallbacks", () => {
  assert.equal(getAuthDisplayName({ full_name: "Dorota Basiura", name: "Dorota" }), "Dorota Basiura");
  assert.equal(getAuthDisplayName({ name: "Dorota" }), "Dorota");
  assert.equal(getAuthAvatarUrl({ avatar_url: "https://example.test/avatar", picture: "https://example.test/picture" }), "https://example.test/avatar");
  assert.equal(getAuthAvatarUrl({ picture: "https://example.test/picture" }), "https://example.test/picture");
});

test("ignores empty, non-string, and unavailable metadata", () => {
  assert.equal(getAuthDisplayName({ full_name: " ", name: 42 }), null);
  assert.equal(getAuthAvatarUrl(null), null);
});
