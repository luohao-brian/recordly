import { app, session, type Session } from "electron";
import { getMediaServerBaseUrl } from "./mediaServer";
import { getPackagedRendererBaseUrl } from "./rendererServer";
import { guardNode, localResource } from "./local/egress";

export function installLocalPolicy() {
	for (const flag of [
		"disable-background-networking",
		"disable-component-update",
		"disable-domain-reliability",
		"disable-sync",
		"no-proxy-server",
		"dns-prefetch-disable",
	])
		app.commandLine.appendSwitch(flag);
	app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
	app.commandLine.appendSwitch("force-webrtc-ip-handling-policy", "disable_non_proxied_udp");
	if (app.isPackaged) {
		delete process.env.VITE_DEV_SERVER_URL;
		delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
	}
	guardNode();
	const guard = (s: Session) => {
		s.webRequest.onBeforeRequest((details, done) => {
			const allowed = localResource(details.url, [
				getMediaServerBaseUrl(),
				getPackagedRendererBaseUrl(),
				!app.isPackaged && process.env.VITE_DEV_SERVER_URL
					? new URL(process.env.VITE_DEV_SERVER_URL).origin
					: null,
			]);
			if (!allowed) console.warn("[本地模式] 已阻止非本地资源", details.resourceType);
			done({ cancel: !allowed });
		});
		s.on("will-download", (event) => event.preventDefault());
	};
	app.on("session-created", guard);
	void app.whenReady().then(() => guard(session.defaultSession));
}
