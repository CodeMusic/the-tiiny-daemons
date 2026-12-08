# What a real Tiiny answers (recorded 2026-12-08)

Recorded from one real device over USB with GETs, plus two short chats to an already-loaded model. Nothing was
downloaded, started, stopped, deleted or installed. Samples are trimmed; ids and descriptions are the store's, nothing
personal. **Tasks 3, 9 and 16 read this file.**

## Addressing and key

- Base: `http://<device-ip>` (USB: `172.28.34.1`). Header `Authorization: Bearer <key>` on everything except
  `GET /v1/video/health`. Without a key: `401`.
- **The `Host` header does not matter** for models, store, NPU, agents, chat, music and video: the same reply came
  from `p8800.api.tiiny`, `openai.api.tiiny`, `api.tiiny` and a bare IP. **Only connectors need
  `Host: connector.api.tiiny`.**
- The documented `/api/v1/...` paths are real; the OpenAI-style `/v1/models` lists loaded chat models only (see below).
  The documented `/v1/status` and `/v1/mcp/servers` exist **only** with `Host: connector.api.tiiny`.

## Routes

| Job | Method + path | Host | Result |
|---|---|---|---|
| Downloaded models | `GET /api/v1/models/` | any | 200 `{object:"list", data:[model]}` |
| Same, with downloads in flight | `GET /api/v1/models/?including_downloading=true` | any | 200 same shape; adds `context_window, guidance_scale, image_size, recommend_rank, steps, system_prompt_url, update_*` |
| Running models | `GET /api/v1/models/running` | any | 200 `{running:[ids], pending:[], instances:{running:[instance]}}` |
| OpenAI model list (loaded chat only) | `GET /v1/models` | any | 200 |
| Store | `GET /api/v1/models/online_models` | any | 200 bare **array** (108 rows, about 350 KB) |
| NPU | `GET /api/v1/npu/status` | any | 200 |
| Agents | `GET /api/services` | any | 200 bare array |
| Agent download status | `GET /api/services/download/<id>/status` | any | 200 |
| Connectors | `GET /v1/status` | `connector.api.tiiny` | 200 |
| MCP servers | `GET /v1/mcp/servers` | `connector.api.tiiny` | 200 (empty: `[]`) |
| Chat | `POST /v1/chat/completions` | any | 200; `"stream":true` gives SSE |
| Speech | `POST /v1/audio/speech` | any | **not tried** (no TTS model loaded) |
| Music info | `GET /v1/music/info?model=<id>` | any | `503` unless a music model is loaded |
| Video info / health | `GET /v1/video/info`, `/v1/video/health` | any | `503` unless a video model is loaded |
| Video jobs | `GET /v1/videos` | any | 200 `{object:"list", data:[]}` |
| Tasks (documented) | `GET /api/v1/tasks` | any | **404 here**; docs say it exists |

## Documented only, NOT tried (never call these on a live device)

`POST /api/v1/models/<id>/download`, `POST .../start`, `POST .../stop`, `POST /api/v1/models/unload_all`,
`DELETE /api/v1/models/<id>` (also cancels a download), `POST /api/v1/models/import`, `POST /v1/videos` (then poll
`GET /v1/videos/{id}`, fetch `.../content`, `DELETE`), `POST /v1/music/generate/wav` and `/music/generate`
(body `{model, config:{lyrics, caption, seconds_total, reference_audio_base64 (WAV, 10 s+), ...}}`),
`POST /v1/audio/speech` (`{model, input, voice, response_format}`), `/v1/images/generations`, `/v1/audio/transcriptions`.
Agents: TiinyOS's documents give **no install call** for web apps (help-agent.md says install in TiinyOS), so the app
says *Use TiinyOS*. `GET /api/services` only lists them.

**Video: what the gateway sends is partly a guess** (actions/video.py). The calls are documented; their fields were not
recorded from this device. It sends `{model, prompt, size: "832x480", seconds: "4"}` and reads `id`, `status` (`completed`,
`failed`; `expired` and `cancelled` are guesses; anything else is still going) and `progress` (0 to 100). Those names, but for the two guesses, are from
someone else's unofficial notes, made with another TiinyOS ([thezolon/tiiny-api-notes](https://github.com/thezolon/tiiny-api-notes)).
How long the Tiiny keeps a video is not known, so it is fetched the moment it is done. The gateway never deletes one.

## What was loaded on this device at the time

Only `Qwen/Qwen3.6-35B-A3B` (a chat model). **ACE-Step (`ACE-Step/AceStep-XL-Turbo`) is downloaded but not loaded;
voice design (`Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign`) is downloaded but not loaded; no video model is downloaded**
(the store lists one: `lightx2v/MiniMax-H3-Turbo`, type `Text-to-Video`, `not_downloaded`). So speech and the music
test on the Tiiny were not made. `/v1/music/info` and `/v1/video/*` answered `503`
`{"error":{"message":"No suitable model is currently running.","type":"service_unavailable"}}`.

## Samples (trimmed)

### Model row: `GET /api/v1/models/` (and `?including_downloading=true`)

```json
{"id":"Qwen/Qwen3.6-35B-A3B","model_id":"Qwen/Qwen3.6-35B-A3B","fullname":"Qwen/Qwen3.6-35B-A3B",
 "name":"Qwen3.6-35B-A3B","display_name":"Qwen3.6-35B-A3B","type":"Image-Text-to-Text","params":"35B",
 "size":17422442601,"total_size":17422442601,"status":"running","progress":100.0,
 "npu_usage":47,"input":"Text,Image,Video","output":"Text","context_window":262144,
 "thinking":{"supported":true,"toggleable":true,"enabled_by_default":true,"levels":[],"default_level":null},
 "version":20261016,"need_update":false,"downloaded_time":1794764935,"load_time":13,"capabilities":["main"]}
```

- **Name**: `display_name`; **id**: `id` (same as `model_id`, `fullname`); **type**: `type` (a string:
  `Image-Text-to-Text, Text-to-Image, ASR, Text-to-Speech, Music Generation, Text Embedding, Text Generation, Text Reranking, Text-to-Video, Image-to-3D, Image-to-Text, Text Classification`);
  **size**: `size` bytes.
- **Status is one string, `status`**: `downloaded` (on disk, not loaded), `running` (loaded), `not_downloaded`
  (store only). There is **no boolean `downloaded` or `loaded`**: loaded means `status=="running"`, downloaded means
  `status` is `downloaded` or `running`.
- **NPU share** per model is `npu_usage`, an integer **percent of NPU memory** the model needs (47 of 100). The values in
  the downloaded list are what a model *would* take: Kokoro 0, Embedding 1, ASR 6 to 8, TTS 5 to 7, Z-Image 23, ACE-Step 40.
- **Downloading progress**: `progress` is a float 0 to 100 (100 for everything on disk). No row was mid-download, so a
  downloading row's `status` string is **unrecorded** (the docs show only `GET ...?including_downloading=true`).

### Running: `GET /api/v1/models/running`

```json
{"object":"list","running":["Qwen/Qwen3.6-35B-A3B"],"pending":[],
 "instances":{"running":[{"instance_id":"runtime_<uuid>_1","model_id":"Qwen/Qwen3.6-35B-A3B","status":"running",
  "port":9095,"created_at":1796696795,"last_inference_time":1796711447,"active_request_count":2,"npu_usage":47,
  "progress":100.0,"type":"Image-Text-to-Text","display_name":"Qwen3.6-35B-A3B","input":"Text,Image,Video","output":"Text"}],
  "pending":[]}}
```

### Store row: `GET /api/v1/models/online_models` (array)

```json
{"fullname":"google/gemma-4-26B-A4B-it","model_id":"google/gemma-4-26B-A4B-it","name":"gemma-4-26B-A4B-it",
 "type":"Image-Text-to-Text","params":"26B","status":"not_downloaded","progress":0,"npu_usage":37,
 "context_window":131072,"input":"Text,Image","output":"Text","downloads":3623,"likes":21,"need_update":false,
 "version_label":"20261106","tags":[{"tag_name":"gemma-4-26B-A4B-it","size":13798472157,"version":20261019,
   "status":"not_downloaded","progress":0}]}
```

The store row has **no top-level `size`**: it is `tags[].size` (bytes). Statuses seen: `downloaded`, `running`,
`not_downloaded`. It has `thinking`, `supported`, `desc` (long markdown, drop it) and icon paths like
`/api/v1/models/online_models/<id>/icon`.

### NPU: `GET /api/v1/npu/status`

```json
{"hm_smi_available":true,
 "devices":[{"device_id":0,"util_percent":94.45,"mem_used_mb":22697.0,"mem_total_mb":49024.0,"temp_c":null,"power_w":null,"model":"LQ50-48GB"}],
 "cpu":{"total_percent":42.8},"memory":{"usage_percent":33.2},
 "occupants":[{"app_id":"API","activate_model":[{"model_name":"Qwen/Qwen3.6-35B-A3B","instance_id":"runtime_<uuid>_1",
   "port":9095,"active_request_count":2,
   "active_tasks":[{"task_type":"API","app_id":"API","modality":"chat","started_at":1796711313.22}]}]}],
 "npu":{"status":"ready","status_message":"The NPU is ready.","reason":null,"failure":null}}
```

NPU total = `devices[0].mem_total_mb` (49024), used = `mem_used_mb`, load = `util_percent`. **Per model**: use
`occupants[].activate_model[]` (`model_name`, `active_request_count`) plus `npu_usage` percent from the model row
(47% of 49024 MB is 23.0 GB, matching `mem_used_mb`). The reply also carries a device serial (`sn`) and PCI address:
**drop them**.

### Agents: `GET /api/services`

```json
[{"id":"tiinymusic","name":"tiinymusic","ports":[{"host_port":51000,"container_port":18880,"protocol":"tcp","service_name":"tiiny-music"}],
  "cloud_app_id":"tiinymusic","cloud_version":"v1.1.2","status":"stopped","created_at":"2026-11-15T16:22:49Z"}]
```

Two installed: `tiinymusic` and `tiinyvisuals` (both `stopped`). `compose_file` is a large docker-compose string: drop it.
Download status: `{"app_id":..,"status":"completed","phase":"pulling_images","overall_progress":100,"downloaded_bytes":..,"total_bytes":..,"error":null}`.

### Connectors: `GET /v1/status` with `Host: connector.api.tiiny`

```json
{"service":"connectors","channels":{"discord":{"enabled":true,"running":false,"connected":false,"detail":"Discord token not configured"},
 "telegram":{...},"whatsapp":{...},"x":{...},"email":{"enabled":false,...}},"queues":{"inbound_events":0,"subscribers":2}}
```

This is **not** the documented connectors array (`name, category, status`). Per-channel `connected` is the field.

### `GET /v1/models` (OpenAI view, loaded chat models only)

```json
{"object":"list","data":[{"id":"Qwen/Qwen3.6-35B-A3B","aliases":["default"],"type":"Image-Text-to-Text",
 "supports_chat":true,"supports_vision":true,"supports_video":true,"context_window":262144,
 "thinking":{"supported":true,"toggleable":true,"enabled_by_default":true}}]}
```

### Chat

Request: `{"model":"Qwen/Qwen3.6-35B-A3B","messages":[{"role":"user","content":"Say hi in one word."}],"max_tokens":16,"thinking_enabled":false}`.

- **Non-stream**: sent first; **no reply in 180 s** (the client gave up; the device already had 2 active API requests).
  Its body shape is therefore **not recorded**; it is the standard OpenAI `chat.completion` per the docs.
- **Stream** (`"stream":true`): `200`, `Content-Type: text/event-stream; charset=utf-8`, chunked, `cache-control: no-cache`,
  headers at once, then `: keep-alive` comment lines every 15 s while queued (5 of them), first data event at **82.6 s**,
  done at 82.7 s. Events are OpenAI chunks, the model's own id and `object:"chat.completion.chunk"`:

```
: keep-alive

data: {"choices":[{"finish_reason":null,"index":0,"delta":{"role":"assistant","content":null}}],"id":"chatcmpl-<id>","model":"Qwen/Qwen3.6-35B-A3B","object":"chat.completion.chunk"}
data: {"choices":[{"finish_reason":"stop","index":0,"delta":{}}],"id":"chatcmpl-<id>","object":"chat.completion.chunk"}
data: {"choices":[], ... usage chunk ...}
```

The text deltas between them were cut by the recorder's print limit and not kept; the closing event with empty
`choices` carries usage. Queueing, not generation, caused the 82 s.

## Surprises for the gateway

1. **Thinking is on by default** for Qwen3.6; send `"thinking_enabled": false` for short replies.
2. **A busy device can be silent for minutes.** Two other requests were active on the NPU; a non-streaming chat sent no
   byte for over 180 s. Streaming answers headers at once and sends `: keep-alive` SSE comments every 15 s until
   tokens begin, so **stream even when the caller wants one answer** and join it in the gateway.
3. Loaded and downloaded are one `status` string, not two booleans; store sizes live in `tags[]`.
4. Host does not route (except connectors); one base URL is enough.
5. Music, video and voice-design are downloaded or listed, but **loading them is a start call the app must not make
   unasked**; a `503` "no suitable model is currently running" is the not-loaded answer.

## ACE-Step on this machine (127.0.0.1:8001, ACE-Step 1.5 API, not the Tiiny)

`GET /health` answered `{"data":{"status":"ok","models_initialized":true,"llm_initialized":true,"loaded_model":"acestep-v15-turbo","loaded_lm_model":"acestep-5Hz-lm-1.7B"}}`.
Its OpenAPI lists no cover field (the generate route's body is not in the schema), but the source takes them:
`POST /release_task` accepts JSON or **multipart** with `task_type` (`text2music`, `cover`, `repaint`, `lego`,
`extract`, `complete`), `src_audio` (an uploaded file) or `src_audio_path` (a path on that machine),
`reference_audio` / `reference_audio_path`, and `audio_cover_strength` (default 1.0). **Cover mode with a source
audio exists and worked**: one test, source a 20 s sine melody of ROVERCUB's part, `audio_duration=30`,
`audio_cover_strength=0.8`, 8 steps; queued at once, 45 s of generation plus about 50 s of first-use model loading.
**The result was 20 s, not 30**: cover follows the source's length. Poll `POST /query_result {"task_id_list":[id]}`
(the `result` is a JSON string inside JSON; `status` 1 is done), fetch from the `file` path (`/v1/audio?path=...`).
Output is 48 kHz stereo WAV.

## Tailscale Funnel and Cloudflare Tunnel (read 2026-12-08)

| | Tailscale Funnel | Cloudflare Tunnel |
|---|---|---|
| Permanent address | A name under your tailnet, `<device>.<tailnet>.ts.net`; the page does not say it can change | Named tunnel: stable hostname on your domain. Quick tunnel (`trycloudflare.com`): **random, new each run** |
| Domain needed | No; only names in your tailnet's domain | Named tunnel needs a domain on Cloudflare DNS (third-party source; official page silent); quick tunnel needs none or an account |
| Request time | No time limit documented; bandwidth capped, not configurable, figure not given | Default 125 s of silence from the origin gives a 524 (only Enterprise can raise it); 900 s idle; 30 s write timeout |
| Body limit | Not documented | 100 MB on Free and Pro, 200 MB Business (413 above) |
| Other | Ports 443, 8443, 10000 only; TLS only; **beta**; needs `funnel` policy attribute | Quick tunnel: 200 in-flight requests, **no SSE**, no uptime promise |
| Cost | Offered on all plans; the page states no price | Not stated on the pages read; Cloudflare's Zero Trust pages should be checked |

Silent-request answer: with Cloudflare a request silent more than 125 s dies, so the gateway must stream or send
keep-alives (the Tiiny itself does every 15 s). Funnel documents no limit. Neither page states a streaming policy,
so a stream through either must be tested before it is relied on.

Links: [Tailscale Funnel](https://tailscale.com/kb/1223/funnel), [Cloudflare connection limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/),
[524 error](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/),
[Quick Tunnels](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/),
[Cloudflare Workers limits (body size)](https://developers.cloudflare.com/workers/platform/limits).
