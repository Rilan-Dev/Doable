import test from "node:test";
import assert from "node:assert/strict";
import { publishedHost, publishedPort } from "../../runtime/published-process-proxy.js";

test("published hosts must be a single label under the configured domain", () => {
  assert.equal(publishedHost("Example-123.ostechnologies.in:443", "ostechnologies.in"), "example-123.ostechnologies.in");
  for (const host of ["evilostechnologies.in", "a.b.ostechnologies.in", "ostechnologies.in", "-bad.ostechnologies.in", "example.org"]) {
    assert.equal(publishedHost(host, "ostechnologies.in"), null);
  }
  assert.equal(publishedHost("a.example.com", undefined), null);
});

test("published upstreams are restricted to allocated loopback ports", () => {
  assert.equal(publishedPort("127.0.0.1:30000"), 30000);
  for (const addr of [null, "localhost:30000", "127.0.0.1:40000", "10.0.0.1:30000", "127.0.0.1:80"]) {
    assert.equal(publishedPort(addr), null);
  }
});
