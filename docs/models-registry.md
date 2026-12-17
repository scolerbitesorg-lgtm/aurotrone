# Models and tools registry

Living list of the small and free models Arow can use. Every row has a source link and the date it
was checked. Size and license are taken from that source, not from memory. If a fact was not
checked against a source, the cell says `unverified`.

Rules for this file:

- Small and free first. A model that needs a paid card starts at the bottom.
- No card means the weights or the API can be used without adding a payment method.
- "Used in Arow" is the real status, not the plan.
- New finds get added with their own source link and check date. Nothing is added from a reel or a
 list post without opening the real repo or model page first.

Last updated: 17 Dec 2026.

## Arow fleet models (v7 GGUF, 7 roles)

Each role has its own fine-tuned GGUF built from the v7 training run. Sizes are the real files in the
Kaggle notebook output (`notebookf24ccf8ee5`, 7.95 GB total). Ports are the ports the model server was
given in `~/start-models.sh`. Current URLs are the live trycloudflare tunnels checked on 17 Dec 2026
10:14 IST (`/health` -> `{"status":"ok"}`).

| Role | File | Size | Port | Current URL (checked 17 Dec 2026) | tok/s (node3, 5 models on 4 vCPU) | Held-out (v7 GGUF) |
| --- | --- | --- | --- | --- | --- | --- |
| pa (helper) | pa-Q4_K_M.gguf | 379.4 MB | 8086 | https://criterion-gives-begun-dept.trycloudflare.com | 29.23 | 23/24 |
| writer | writer-Q4_K_M.gguf | 636.9 MB | 8082 | https://compiler-owned-section-wool.trycloudflare.com | 33.60 | 15/17 |
| researcher | researcher-Q4_K_M.gguf | 770.3 MB | 8081 | https://charts-chem-wool-opera.trycloudflare.com | 28.01 | 16/16 |
| coder | coder-Q4_K_M.gguf | 940.4 MB | 8083 (`unverified`: runs on the Kaggle workers server, not node3) | Kaggle workers server: https://frequencies-facts-list-confidential.trycloudflare.com | 16.39 (CPU 4 threads) | 16/18 |
| browser_login | browser_login-Q4_K_M.gguf | 940.4 MB | 8084 (`unverified`: runs on the Kaggle workers server, not node3) | Kaggle workers server: https://frequencies-facts-list-confidential.trycloudflare.com | 16.20 (CPU 4 threads) | 16/16 |
| critic | critic-Q4_K_M.gguf | 1629.4 MB | 8085 | https://cycles-cut-immunology-ranging.trycloudflare.com | 10.98 | 12/16 |
| planner | planner-Q4_K_M.gguf | 2285.7 MB | 8087 | https://accounts-karma-officially-prayers.trycloudflare.com | 9.65 | 12/17 |

Fleet total on the v7 held-out set: 111/124 = 89.5% (base model 65/124).

Two facts to keep in mind:

- The node3 tunnels are trycloudflare quick tunnels. They die when the studio idle-sleeps (10 min) and
 they come back with new URLs, so the URL column goes stale after every restart.
- node3 runs five models on one 4-vCPU box. pa measured 55.89 tok/s alone and 29.23 with all five up.

## Registry

| Model | What it does | Size / VRAM | License | Cost | Card needed | Source | Checked | Used in Arow | Suggested for |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mirage (Cactus) | One small vision model: describe an image, detect objects, read text (OCR), segment, decide, embed | 51.3M params, 21.6 MB file with 2-bit Cactus Quants; runs on phone/CPU class hardware | Apache-2.0 | Free (local weights) | No | [HF Cactus-Compute/mirage](https://huggingface.co/Cactus-Compute/mirage), [blog](https://cactuscompute.com/blog/mirage) | 2026-12-12 | Being wired now: local detection in the captcha path, Gemini verifies before the click | Captcha grid detection, screenshot reading, form field finding, video frame scene check, photo captions |
| Gemini (vision) | Hosted multimodal: reads images, screenshots, documents and answers about them | API only, nothing local | Proprietary (Google API terms) | Free tier on several models, paid per token above it | No (AI Studio free tier; billing only if you move to paid) | [Pricing](https://ai.google.dev/gemini-api/docs/pricing), [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits), [API keys](https://ai.google.dev/gemini-api/docs/api-key) | 2026-12-12 | Yes, the hub's vision tool | Captcha verification, screenshot understanding, document and form reading |
| Nemotron 3.5 Super VL (NVIDIA) | Open vision-language MoE: reasoning, coding, tool use, document and video understanding, 1M context | 120B total / 12B active; BF16 build ~240 GB (from param count), NVFP4 build for smaller machines | OpenMDW-1.1 | Free endpoint on NVIDIA build and on OpenRouter's free tier | No | [HF nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16](https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16), [OpenRouter free](https://openrouter.ai/nvidia/nemotron-3.5-super-vl:free) | 2026-12-12 | Partly: the NVIDIA key is already in the hub's provider router | Heavy vision reasoning, long PDF and video understanding, OCR fallback when Mirage is unsure |
| FLUX.1 [schnell] | Text to image in 1 to 4 steps | 12B params; needs a GPU, about 24 GB in bf16 and about 12 GB in fp8 (approximate) | Apache-2.0 | Free weights; free hosted route through Cloudflare Workers AI's 10,000 Neurons/day | No | [HF black-forest-labs/FLUX.1-schnell](https://huggingface.co/black-forest-labs/FLUX.1-schnell), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) | 2026-12-12 | Yes, image generation | Reel thumbnails, scene images for make_video, product shots |
| Wan 2.2 TI2V-5B | Text to video and image to video at 720p 24fps | 5B params; runs on one 24 GB consumer GPU (4090) | Apache-2.0 | Free weights (self hosted); hosted APIs are paid | No for the weights | [HF Wan-AI/Wan2.2-TI2V-5B](https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B), [GitHub Wan-Video/Wan2.2](https://github.com/Wan-Video/Wan2.2) | 2026-12-12 | No | Real video clips for reels, upgrade over frame animation in make_video |
| LTX-Video | Fast video generation, 2B and 13B, distilled variants for low VRAM | 2B distilled for light VRAM, 13B for quality | Code Apache-2.0 ([LICENSE](https://github.com/Lightricks/LTX-Video/blob/main/LICENSE)); weights use a per-version license linked on the model card (`unverified` name) | Free weights | No | [HF Lightricks/LTX-Video](https://huggingface.co/Lightricks/LTX-Video) | 2026-12-12 | No | Quick draft clips, image to video, previews before a longer render |
| Edge TTS | Microsoft neural voices over a websocket, no API key | Small Python package, no GPU | LGPL-3.0 (the package) | Free, no key | No | [GitHub rany2/edge-tts](https://github.com/rany2/edge-tts) | 2026-12-12 | Yes, voice | Hindi and English narration, quick voice replies |
| Kokoro-82M | Open text to speech, 82M params | 327 MB weights (`kokoro-v1_0.pth`), runs on CPU | Apache-2.0 | Free weights | No | [HF hexgrad/Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) | 2026-12-12 | Yes, TTS through GitHub Actions | Voice memos, longer narration, second voice next to Edge TTS |
| Whisper large-v3-turbo (Groq) | Speech to text, multilingual | Hosted API | MIT (OpenAI weights); Groq service terms apply | Free plan ($0) on Groq, rate limited; paid $0.04 per hour for this model | No (free plan) | [Groq speech-to-text docs](https://console.groq.com/docs/speech-to-text), [plans](https://console.groq.com/settings/billing/plans) | 2026-12-12 | Yes, voice to text | Voice note transcription, reel captions, meeting notes |
| Tesseract | Classic OCR engine, LSTM based, 100+ languages | CPU only; per-language traineddata, fast and standard variants (`unverified` file sizes) | Apache-2.0 | Free | No | [GitHub tesseract-ocr/tesseract](https://github.com/tesseract-ocr/tesseract), [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) | 2026-12-12 | No | Offline OCR on clean scans, PDF text, no API call needed |
| Sculta | Text to 3D through an MCP server or CLI: B-rep modeling, STL/GLB/STEP export, zero-GPU studio renders | About 1.7 MB native, about 0.8 MB WASM | GPL-3.0 | Free | No | [GitHub wrong-nebula/sculta](https://github.com/wrong-nebula/sculta) | 2026-12-12 | No, offered and not joined yet | Client 3D parts, phone stands, product models, printable STL |
| Cohere Transcribe 2 | Open speech to text: 14 languages, word timestamps, language detection | 2B params (file size `unverified`) | Apache-2.0 | Free weights, runs locally | No | [HF CohereLabs/cohere-transcribe-2.0](https://huggingface.co/CohereLabs/cohere-transcribe-2.0) | 2026-12-16 | No | Local transcription that removes the Groq rate limit from voice notes and captions |
| Unlimited-SVG (Baidu) | Redraws any image as a structured, editable SVG | 3B total / 0.5B active per the model card (file size `unverified`) | MIT | Free weights | No | [HF baidu/Unlimited-SVG](https://huggingface.co/baidu/Unlimited-SVG) | 2026-12-16 | No | Logos, thumbnail text, vector versions of client art |
| context-mode | Local plugin that keeps tool output out of an agent's context window, with a sandbox and SQLite FTS5 search | Plugin, no model weights | Elastic License 2.0 (source available, not OSI; do not resell it as a service) | Free | No | [GitHub mksglu/context-mode](https://github.com/mksglu/context-mode) | 2026-12-16 | No | Keeping long tool output out of the hub's context window |
| Grog3D (Meta) | Photos into a complete textured 3D scene mesh | File size `unverified` | fair-noncommercial-research: not for client work | Free weights | No | [HF facebook/grog3d](https://huggingface.co/facebook/grog3d) | 2026-12-16 | No | Experiment only, not for client work |

## Notes that do not fit in the table

- Mirage is the model that made this list worth keeping. 22 MB for describe plus detection plus OCR
 plus segmentation is why the captcha path can run locally and keep Gemini for the final check.
- Gemini free tier limits are per project, not per key, and reset at midnight Pacific time.
- Nemotron 3.5 Super VL is the big one here. Free endpoint, but 120B total, so it is an API model
 for Arow, never a local one.
- FLUX on Cloudflare Workers AI is a free daily allocation, not unlimited. 10,000 Neurons per day
 covers roughly a hundred images at the current rate.
- Wan 2.2 and LTX-Video both want a real GPU. The hub's current make_video works without one, so
 these only pay off on a machine with a GPU or a hosted GPU job.
- Groq bills Whisper per hour of audio and its free plan is rate limited, so long audio should be
 chunked.
- LTX-2.5 is out (video plus audio) but it is gated behind "Agree and Access" and its license is
 unchecked, so the LTX row still points at LTX-Video.
- The fleet models above are not hosted APIs. They are local GGUFs served by `llama-server` from
 `~/start-models.sh` on the model boxes, and their tunnels change on every restart.

## Watchlist (not verified, do not use yet)

Candidates found but not opened and checked against their own source. Move a row into the registry
only after its size and license are read from the real page.

- Moondream 2 (small VLM) - check params and license.
- YOLOv8n / YOLO11n (object detection, few MB) - check license terms for commercial use.
- PaddleOCR (OCR, multilingual) - check size and license.
- Whisper tiny/base via `whisper.cpp` (local speech to text) - check license and CPU speed.
- SmolVLM 256M / 500M (vision) - check license and real quality.

## How this file gets updated

Every week: Hugging Face trending and new models, GitHub trending, and free model lists. Only what
is genuinely useful for the projects gets added, with the source link and the check date. Hype
entries stay in the watchlist until they prove out. When a row's usage changes in Arow, the "Used in
Arow" cell changes with it.
