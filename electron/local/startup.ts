// This entry runs once, before any module resolves userData, sessionData or renderer URLs.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import { libraryPaths } from "./storage";
import { detachWindowsGui } from "./windowsGui";

if (process.platform === "win32" && app.isPackaged && process.env.RECORDLY_LOCAL_BUILD === "1") {
	detachWindowsGui();
}

if (app.isPackaged) delete process.env.VITE_DEV_SERVER_URL;
const { media, exportsDir, profileDir } = libraryPaths(
	app.getPath("home"),
	app.getPath("appData"),
	app.isPackaged,
);
process.umask(0o077);
for (const dir of [path.join(profileDir, "session"), media, exportsDir])
	mkdirSync(dir, { recursive: true, mode: 0o700 });
app.setPath("userData", profileDir);
app.setPath("sessionData", path.join(profileDir, "session"));
app.setPath("downloads", exportsDir);
app.setName("Recordly");
