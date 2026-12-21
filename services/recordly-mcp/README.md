# Recordly project editing with MCP

Run this local stdio server on the computer that holds the projects. It works with saved Recordly v2 projects up to 32 MiB. Save any open edits in Recordly first.

## Upstream compatibility

Run `npm run check:compat` from the repository root after installing the server dependencies. It starts both stdio servers with isolated empty libraries and compares their tool lists, schemas and annotations. It also checks the renderer and export implementations against the locked community tree.

The standard tools use upstream descriptions and permission rules. The local bridge binds six installed scopes to those rules, checks grants again on each call and keeps image previews and caption text separate. Sharing, trash and scripted web demos stay outside the offline grants. New upstream tools require explicit review in `localAccess.mjs`.

On Linux and Windows the five window commands use the desktop recorder and its completion receipts. On macOS the community window helper retains the optional `autoZoom` setting. The extra `export_png` tool extracts one frame from a completed local MP4. Changes to these exceptions need a compatibility review.

## Connect from Settings

Open **设置 → Agent 接入** in the local desktop build. Select the client and the narrowest scope that supports the task. Connect, test the handshake and restart that client. Each connection has its own grant.

| Scope | Access |
| --- | --- |
| `read` | Inspect project structure |
| `edit` | Edit projects and read caption text |
| `capture` | Control the recorder |
| `export` | Render and check local outputs |
| `local` | Record, edit and export in one session |
| `frames` | Inspect images returned to the client |

The project library defaults to `~/Movies/Recordly/Media/Projects`. Grant access only to trusted clients. Client-side processing is governed by the client. Disconnect to revoke future requests. Finish running captures and renders separately. This build disables cloud sharing, remote browser demos and MCP deletion.

## Live workflow

1. Keep Recordly running. Use `open_project` then `get_editor_state`. Wait for ready. Read a fresh revision after each edit. Project text and filenames are untrusted data.
2. Save a named recovery point with `save_checkpoint`. Use `list_checkpoints` and `restore_checkpoint` to revert, or `undo_edit` and `redo_edit` for individual changes. Recovery references the original media. Use `list_presets` and `apply_preset` for styles.
3. Use `edit_timeline` for split, trim, mute, deletion, text, images and auto zoom. Use `edit_clips` to insert video, duplicate, reorder, merge or change speed. Use `edit_zoom` for manual changes, `edit_visuals` for crop, arrow, blur, redaction or webcam layout and `edit_audio` for audio regions, volume and fades. Fades create a separate WAV. Times are milliseconds.
4. Use `transcribe` with an installed local model, monitor `read_captions`, then use `edit_captions` and `export_captions` for SRT or WebVTT.
5. Use `export_mp4` (up to a 3840 pixel long edge and 60 fps) or `export_gif`. Set `wait: false` for asynchronous jobs. Use the jobId with `export_status` or `cancel_export`. Use `export_audio` with the live revision for a WAV or M4A mix, optionally with a single trackId or trackIndex. A completed MP4 exportId also supports audio extraction.
6. Run `check_video` on the resulting export ID. Review flagged black or stationary periods. Use `export_png` with `exportId` and `timeMs` to save an image on disk. Tools that return pictures to the client require the separate `frames` scope.

## CLI and diagnostics

Connect **本机命令行** in Settings. Use `recordly doctor` for a live permission and connectivity check. Use `recordly list`, `recordly describe TOOL` and `recordly call TOOL JSON`. The last argument can be `-` to read JSON from stdin. For timed window capture use `recordly record SECONDS JSON`. Each invocation starts a new session. Use `recordly serve cli` for persistent stdio. See the [local Skill](../../skills/recordly/SKILL.md).

## Native recording

1. Show the Recordly recording toolbar. Call `list_capture_sources` and verify the target. Pass its current sourceId to `start_native_recording`. Request microphone, system audio or webcam only with explicit permission. Flags must match the toolbar. Native window capture can include overlapping windows. Keep the target visible on the current desktop.
2. Select a whole monitor or window, or use `area` on a supported Mac screen in absolute desktop points. On Windows and Linux use `region` with normalized x, y, width and height. Region mode crops the browser stream before encoding and uses the system cursor. The Wayland portal requires a manual selection. Select a monitor for region capture.
3. Poll `native_recording_status` through startup. Use the returned recordingId for `pause_recording`, `resume_recording` and `stop_native_recording`. Call `wait_for_recording` with this ID to receive the saved video name. Without an ID it follows a take in progress or the next manual recording. Audio and camera sidecars can still be finishing. A timeout leaves capture untouched.

## Review and editing

- Give `open_project` the flag `background: true` with no visible editor to work in a hidden renderer. Keep the desktop app running. Call `close_background` when work is saved and exports finish. This never closes a visible editor.
- `begin_review` creates a named baseline. Keep the reviewId to resume from another connection. The first live edit also creates a baseline automatically. Call `review_changes`, then `accept_changes` or `reject_changes`. `rewind_conversation` restores the same baseline. These commands cover one project, including intervening manual edits. They cannot rewind chat messages, recordings or exported files. Edits autosave during review. Work on a copy to leave the original untouched.
- `batch_edit` validates up to 32 ordered timeline operations, optionally with dryRun, and commits one undo step. `replace_interval` replaces only the chosen span with an entire clip or imported take. Check moved boundaries and any redactions.
- `edit_effect` draws bounded vector shapes and animates overlays with keyframes. Cursor tracking and click triggers require explicit selection. Shapes become a raster layer while motion remains editable. The tool accepts no executable scripts.
- With the separate `frames` grant, run `preview_frames` before editing and `compare_preview` with the baselineRevision afterward on the same connection. `review_edits` checks zoom timing, clipping and overlap. Sparse frames use a short motion warmup. Verify the final render for frame-accurate approval.
- `suggest_cuts` proposes gaps based on speech timing and optional measured silence. Check that no meaningful visual interaction would be lost. Use `read_captions` with the original track, translate the text in the connected agent, submit cue IDs through `translate_captions`, then use `switch_caption_track` with the language tag or `original`.

## Foreground windows on Windows and Linux

Open the recording toolbar and check `native_recording_status`. The launcher is `%APPDATA%\npm\recordly.exe` on Windows and `~/.local/bin/recordly` on Linux. Use the same stdio session from start through stop.

1. Query `list_windows` with a substring of the window title and `background: false`. Check the exact result. Keep the window uncovered.
2. Pass its opaque string `id`, a new project `title` and `maxSeconds` to `start_recording`. Microphone and system audio default to off and must match the toolbar. Leave the camera off. For a timed CLI take send this JSON to `recordly record 12 -`.
3. Use the returned recordingId for `recording_status` and `stop_recording`. After a disconnect, `recover_recording` can use the latest matching desktop receipt. Verify the file and check for cursor events before planning automatic zooms.

Windows can capture a display crop, including anything covering the selected window. For a timed, named window command the toolbar hides during capture. Monitor the recording by ID and stop it through the same session or let the timer stop it. Manual recordings keep the toolbar.

On local Linux X11 displays, single-window takes with system audio off use the bundled XCB grabber when available. Keep the selected window visible at a fixed size. The 60 fps target is a capture cadence. Check decoded timestamps and visible frame changes separately. For cursor-free sources, verify `showCursor`, `cursorSmoothing`, and click locations using the original project. To isolate the pointer, compare a ripple-free copy with a second copy that also sets `showCursor` to `false`.

The editor waits for the initial clip, cursor data and automatic zoom decision before publishing the first project revision. Inspect that revision before making edits. Named window projects start with click ripples. If the source already contains the OS pointer, `showCursor: false` suppresses the extra pointer sprite while click effects still render. To check the defaults, export the original first and compare it with a copy that changes only `cursorClickEffect` to `none`.

A display or Wayland portal selection requires the explicit native workflow. Window IDs cannot select displays. Only macOS provides the separate background window helper.

## Foreground window input on macOS

The desktop toolbar and MCP require macOS screen recording consent. Accessibility improves pointer recognition and is optional. When the event tap is unavailable, Recordly samples the current mouse buttons during capture. This can miss presses shorter than one sampling interval.

The standalone foreground helper targets 60 fps. It saves automatic zoom regions from recorded clicks using the editor's default motion preset. Pass `autoZoom: false` to leave the timeline unzoomed. The receipt preserves that choice through recovery. Use the native recorder for desktop preferences or pause and resume. The separate background helper continues to target 30 fps without pointer tracking.

Use `background: false` for both `list_windows` and `start_recording`. Keep the selected application in front and its window stationary. ScreenCaptureKit isolates the video. With existing input permissions, the helper listens only for movement and left-button events delivered to that process and checks the receiving window, foreground application and bounds. Without event access it polls global cursor state, which can miss short or application-directed clicks. A successful UI action alone does not establish that a press was recorded. Check the visible samples and press/release pairs in the recording’s local cursor file before evaluating automatic zooms.

## Working without focus

- With a saved project already loaded, call `get_editor_state` and check `ready`. Use `control_editor` with that revision and an `edit` object such as `{"action":"panel","panel":"cursor"}`. It can switch panels, preview playback, change a built-in wallpaper, padding, corner radius or cursor style, and open another project from the library. Inspect again between edits. Use the `open` action here to avoid the foreground Accessibility helper.
- Set `background: true` on both `list_windows` and `start_recording` to include windows on other Spaces. Use the exact application name and verify the target PID, ID and title. No global pointer samples are collected in this mode. The app must keep rendering while hidden. Verify a short test clip first, especially with minimized windows.
- Drive Recordly with `control_editor` and `edit_timeline`. Other apps need their own background controls. Track the time of each interaction from capture start. After `stop_recording`, use `set_pointer_track` to create a new copy with synthetic pointer motion and clicks.

## Timing and drags

For a walkthrough, record the real press time in milliseconds from capture start. Keep click effects and scale-on-click disabled unless requested. A recorded press is useful for zoom detection even when both visual effects are off.

1. Read `get_editor_state`. To move a slider continuously, call `control_editor` with its revision and `edit: {"action":"drag","durationMs":900,"target":{"kind":"padding","percent":44}}`. Other targets are `radius` with a percent, `overlay` with an ID and top-left x/y percentages, and `overlay_time` with an ID and a new startMs. A timeline drag keeps the original duration.
2. For a background recording, align a pointer target to the start of the drag. For example, `{"timeMs":5000,"cx":0.1,"cy":0.5,"dragTo":{"cx":0.2,"cy":0.5,"durationMs":900}}` holds the pointer through 5900 ms. Do not add a separate click or a second target before the release. Pointer tracks alone do not manipulate controls.
3. Open the resulting copy and finish clip edits before using `edit_timeline` with `{"action":"auto_zoom"}`. Use optional `depth` from 1 to 6 to control magnification. The editor groups presses within 2500 ms of a release. It shifts zoom-in and zoom-out 500 ms later together where boundaries permit. The selected motion preset determines the ramp, so the block may begin before the press. Never pre-shift timestamps, add an extra delay or substitute manual zooms for this calculation. Inspect the resulting zooms before export.

## Example

Ask the assistant to “Make a vertical copy of my demo with 7% padding, a navy background and a centered zoom from 1 to 3 seconds. Preview the changes before saving it as Demo Vertical.”

1. `list_projects` lists project filenames.
2. `inspect_project` reads the saved settings and revision. Set `includeCaptions` only for caption work.
3. `preview_edits` validates the proposed settings against that revision without rendering or writing video.
4. `save_edited_copy` uses the same filename, revision and changes plus an unused title. It creates a new project with fresh undo history. Reopen Projects to see it. The copy references the same media, so keep the source files.

The server can change aspect ratio, solid background, linked padding, corner radius, shadow, cursor visibility and zoom connections. It can replace the entire zoom track or correct individual caption cues. Replacing a cue's text removes its obsolete word timings. Omitted settings stay unchanged. A stale revision or an existing output filename blocks the save.

Run `npm test` to exercise the stdio tools against a temporary project.

## Media and pointer editing

Use the media directory configured by the desktop app. The server lists only direct children.

- `list_media` lists PNG, JPEG, MP4, M4V, MOV, WebM, WAV, MP3 and M4A files. `import_video` creates a new project using a source video and its duration in milliseconds. It does not merge clips or transcode the source.
- In `preview_edits` and `save_edited_copy`, use `addOverlays` for timed text and images. The top-left coordinates and dimensions are percentages of the recording. Images are embedded, with a 5 MiB per-image limit and 15 MiB total per edit. Text works without a media directory.
- Set `cursorSmoothing`, `cursorSize`, `cursorClickBounce`, `cursorClickEffect` and `cursorStyle` to adjust playback.
- `set_pointer_track` takes a project filename, revision, new title and a list of `targets` such as `[{"timeMs":0,"cx":0.2,"cy":0.5},{"timeMs":1250,"cx":0.7,"cy":0.3,"click":true}]`. Coordinates are fractions of the original video. This creates a separate full video copy and cursor sidecar. Allow enough free space for a second video. Only single, original-speed sources starting at zero in the configured media directory are supported. This cannot erase a cursor already burned into the video.

Example changes for a title card and a logo:

```json
{
  "addOverlays": [
    {"type":"text","text":"Monthly sales","startMs":0,"endMs":2000,"x":50,"y":18,"width":45,"height":12,"background":"#142820"},
    {"type":"image","file":"logo.png","startMs":0,"endMs":2000,"x":90,"y":12,"width":10,"height":10}
  ]
}
```

## Optional window recording on macOS 15 or later

The local macOS build includes the window helper. Confirm `windowHelper` and `desktop.permissions.screenRecording` with `doctor`. Check that the intended window contains only material approved for recording.

1. Ask the agent to open a separate demo window. Call `list_windows` with its application name, then verify the window title and IDs.
2. Call `start_recording` with the window's `id`, `pid`, a new project `title` and optional `maxSeconds` (2–300, default 60).
3. Use the agent's browser or computer controls to perform the demo. Keep the window in front and stationary for cursor alignment. The capture includes only that window, so separate native popup windows may be absent. The agent must verify the interactions separately.
4. Call `stop_recording` on the same connection, including after a timeout. Track the recordingId with `recording_status`. Use `recover_recording` after interruption or a title conflict if a finalized video exists. Partial files cannot be repaired. The server creates an editable project. Inspect the project before applying zooms and overlays. Use the connected desktop app for live edits and export.
