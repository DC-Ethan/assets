import assert from "node:assert/strict";
import test from "node:test";
import { pageHash, parsePageRoute } from "../app/src/domain/route.ts";

test("an empty hash is the home page", () => {
  assert.deepEqual(parsePageRoute(""), { view: "overview", crypto: "btc" });
  assert.equal(pageHash({ view: "overview", crypto: "dual" }), "");
});

test("a refresh keeps the section and the crypto tab", () => {
  assert.deepEqual(parsePageRoute("#crypto/dual"), { view: "crypto", crypto: "dual" });
  assert.deepEqual(parsePageRoute("#crypto/stable"), { view: "crypto", crypto: "stable" });
  assert.deepEqual(parsePageRoute("#crypto/btc"), { view: "crypto", crypto: "btc" });
  assert.deepEqual(parsePageRoute("#us"), { view: "us", crypto: "btc" });
  assert.deepEqual(parsePageRoute("#cash"), { view: "cash", crypto: "btc" });
  assert.equal(pageHash({ view: "crypto", crypto: "dual" }), "#crypto/dual");
  assert.equal(pageHash({ view: "data", crypto: "stable" }), "#data");
});

test("a share link is not treated as a page", () => {
  assert.deepEqual(parsePageRoute("#share=abc"), { view: "overview", crypto: "btc" });
  assert.deepEqual(parsePageRoute("#nope"), { view: "overview", crypto: "btc" });
  assert.deepEqual(parsePageRoute("#crypto/nope"), { view: "crypto", crypto: "btc" });
});
