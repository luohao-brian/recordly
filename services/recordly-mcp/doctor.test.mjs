import assert from "node:assert/strict";
import test from "node:test";
import { permissionIssues } from "./doctor.mjs";

test("desktop permission diagnostics separate toolbar presence from system consent", () => {
	assert.deepEqual(permissionIssues(), []);
	assert.deepEqual(permissionIssues({ screenRecording: "granted", accessibility: true }), []);
	for (const screenRecording of ["denied", "unknown", "restricted", "not-determined"]) {
		const issues = permissionIssues({ screenRecording, accessibility: false });
		assert.equal(issues.length, 1);
		assert.match(issues[0], /屏幕录制/);
	}
	assert.equal(permissionIssues({ screenRecording: "granted", accessibility: false }).length, 0);
});
