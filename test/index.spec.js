import {
	env,
	createExecutionContext,
	waitOnExecutionContext,
	SELF,
} from "cloudflare:test";
import { describe, it, expect } from "vitest";
import worker from "../src";

describe("Keen Analytics Worker", () => {
	it("serves HTML with keen script injection at root (unit style)", async () => {
		const request = new Request("http://example.com/");
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		const text = await response.text();
		expect(text).toContain("Test Site");
		expect(text).toContain("__KEEN_PROJECT_ID__");
		expect(text).toContain("keen-loader.js");
	});

	it("serves keen-loader.js (unit style)", async () => {
		const request = new Request("http://example.com/keen-loader.js");
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("javascript");
		const text = await response.text();
		expect(text).toContain("KeenLoader");
	});

	it("responds to OPTIONS on /__keen/track (unit style)", async () => {
		const request = new Request("http://example.com/__keen/track", {
			method: "OPTIONS",
		});
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(204);
		expect(response.headers.get("access-control-allow-origin")).toBe("*");
	});

	it("responds to POST on /__keen/track with mock (unit style)", async () => {
		const request = new Request("http://example.com/__keen/track", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ event: "test_click", button: "cta" }),
		});
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(200);
		const json = await response.json();
		expect(json.success).toBe(true);
		expect(json.mock).toBe(true);
		expect(json.event).toBe("test_click");
	});

	it("returns 400 when event name is missing (unit style)", async () => {
		const request = new Request("http://example.com/__keen/track", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ button: "cta" }),
		});
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(400);
		const json = await response.json();
		expect(json.error).toContain("Missing");
	});
});
