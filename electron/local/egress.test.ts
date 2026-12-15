import { Socket } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { guardNode, localResource } from "./egress";

describe("local desktop resources", () => {
	const origins = ["http://127.0.0.1:31801", "http://127.0.0.1:31802", null];

	it.each([
		"http://127.0.0.1:31801/?windowType=editor",
		"http://127.0.0.1:31802/playback",
		"file:///media/preview.mp4",
		"blob:http://127.0.0.1:31801/preview",
		"data:image/png;base64,AA==",
	])("loads local content at %s", (url) => {
		expect(localResource(url, origins)).toBe(true);
	});

	it.each([
		"https://example.org/upload",
		"ws://example.org/socket",
		"http://127.0.0.1:31803/",
		"http://user@127.0.0.1:31801/",
		`${origins[0]}@example.org/`,
		"file://remote.example.org/data",
		"not a URL",
	])("denies other destinations at %s", (url) => {
		expect(localResource(url, origins)).toBe(false);
	});

	it("forwards local socket paths and rejects TCP before transport", () => {
		const original = Socket.prototype.connect;
		const transport = vi.fn(function (this: Socket) {
			return this;
		});
		const socket = new Socket();
		try {
			Socket.prototype.connect = transport as typeof original;
			guardNode();
			expect(socket.connect("/tmp/recordly-test.sock")).toBe(socket);
			expect(() => socket.connect(443, "example.org")).toThrow();
			expect(() => socket.connect({ host: "127.0.0.1", port: 8080 })).toThrow();
			expect(transport).toHaveBeenCalledTimes(1);
		} finally {
			Socket.prototype.connect = original;
			socket.destroy();
		}
	});
});
