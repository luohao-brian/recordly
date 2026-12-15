import { Socket } from "node:net";

export function guardNode() {
	const connect = Socket.prototype.connect;
	Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
		const [dest, host] = Array.isArray(args[0]) ? args[0] : args;
		const options =
			typeof dest === "object"
				? dest
				: typeof dest === "string" && dest.startsWith("/")
					? { path: dest }
					: { port: dest, host };
		if (!options?.path || options.port) throw Error("Recordly 仅允许本机进程通信");
		return Reflect.apply(connect, this, args);
	} as typeof connect;
}
export function localResource(url: string, origins: (string | null | undefined)[]) {
	try {
		const u = new URL(url);
		return (
			["blob:", "data:", "about:", "devtools:"].includes(u.protocol) ||
			(u.protocol === "file:" && !u.hostname) ||
			(u.hostname === "127.0.0.1" &&
				!u.username &&
				!u.password &&
				["http:", "ws:"].includes(u.protocol) &&
				origins.includes("http://" + u.host))
		);
	} catch {
		return false;
	}
}
