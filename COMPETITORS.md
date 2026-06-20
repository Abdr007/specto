# Specto — Competitive Landscape (AI Visual Inspection / Defect Detection)

Research current to June 2026. Vendor accuracy figures are self-reported unless tied to a public benchmark — treat with skepticism.

> **Strategic conclusion (decided 2026-06-21): go broad, cross-domain, self-serve.** The dangerous competitor is **Allus AI** (YC F25) — a manufacturing **vision foundation model** (1B params, 1.5B proprietary industrial image pairs over 5 yrs, 99.95%/99.2% accuracy, edge deploy to cameras/PCs/robots, Fortune-500 logos incl. Apple/Tesla/Foxconn/Tencent/Panasonic, ~$1k/site/mo, oversubscribed seed w/ Tencent + YC; Foxconn + NVIDIA founders). Their proprietary-data moat makes a head-on fight on the **factory floor unwinnable with a general VLM.** So Specto does NOT compete there. Specto targets where Allus is structurally absent: **non-manufacturing inspection** (field/asset, logistics/returns, insurance, agriculture, lab, documents) + **long-tail SMBs** too small for a $1k/site sales motion — phone-first, free-to-start, no hardware, conversational, self-improving. A general VLM's cross-domain breadth is an *advantage* there, not a liability. Sources: allus.ai, ycombinator.com/companies/allus-ai, 007venturepartners.com/signals/allus-ai.

## Matrix

| Company | What they do | Training data? | Pricing | Industries | Sales motion | Weakness Specto exploits |
|---|---|---|---|---|---|---|
| **Landing AI** (LandingLens / VisionAgent, Andrew Ng) | No-code supervised classify/detect + **Agentic Object Detection** (zero-shot, NL prompts) | Both; VisionAgent is zero-shot | Free Basic + Enterprise quote | Electronics, medical, automotive | Self-serve + enterprise | Core still supervised; agentic OD not a turnkey QC gate |
| **Instrumental** | Cloud anomaly detection on the line; "Detect" works after ~30 imgs (no golden unit); "Discover" from 5 units | Few-shot / unsupervised | Enterprise quote | Electronics / NPI | Enterprise, services | Electronics-centric; needs their stations; not self-serve |
| **Elementary ML** | No-code routines + Radian camera. $30M Series B (Tiger Global), Toyota Ventures | Supervised | Enterprise quote | EV, medical device, CPG, automotive | Enterprise + hardware | Train-per-defect; hardware lock-in |
| **Matroid** (Reza Zadeh) | No-code "detectors", BYO camera | Supervised | Enterprise quote | Industrial, aerospace, security | Enterprise | Supervised; broad (not QC-pure) |
| **Eigen Innovations** | OneView; thermal + visual + process-data fusion (welding/molding) | Supervised + process data | Enterprise quote | Automotive, plastics, welding | Enterprise + integrators | Niche; integrator-led; complex |
| **Cognex** | In-Sight smart cameras + ViDi/Edge Learning. In-Sight 2800 trains 5–10 imgs/class in minutes, no PC | Few-shot edge learning | Cameras ~$8k–15k | All manufacturing | Hardware channel + integrators | Hardware cost; per-app setup; rigidity |
| **Keyence** | CV-X / IV3 AI vision; deep-learning defects, adaptive lighting; some pre-trained | Some pre-trained; per-app | IV3 $1.5k–3.5k; smart cams $8k–15k; integ $20k–150k | All manufacturing | Premium direct sales | Premium price; closed ecosystem |
| **Neurala** | VIA software, L-DNN; trains on **good images only**, flags anomalies; "Cascade" (2024) | Few-shot / good-only | Quote | General mfg, surface | Enterprise + A3 channel | Software-only (needs cameras); smaller |
| **Robovision** | No-code full-lifecycle vision platform | Supervised (no-code) | Custom | Mfg, agri, healthcare, retail | Enterprise | Not QC-specialized; quote-only |
| **Overview.ai** | Edge AI cameras (NVIDIA/cam, <100ms, on-prem); vision-transformer; deploy in days, 10x fewer imgs; claims 99.9% on micron defects | Supervised, fewer imgs | Per-camera/sub (not public) | Automotive, general mfg | Enterprise + hardware | Hardware lock-in; supervised core |
| **Averroes.ai** | No-code defect detect/classify/segment; integrates w/ existing systems (no new HW); 20–40 imgs/class | Few-shot | **~$1k–$50k/mo** | Semiconductor, electronics, solar, pharma, food | Enterprise SaaS | Bold self-reported claims; still per-class images |
| **Sighthound** | Pivoted to ALPR / vehicle / video redaction — **not mfg QC** | n/a | ALPR Free + Pro | Traffic, security, parking | Self-serve + enterprise | Out of scope |
| **DarwinAI** | Visual inspection AI + compact on-device models | — | **Acquired by Apple, Mar 2024** | (was) electronics/mfg | — | No longer in market |
| **Inspekto (S70)** | "Autonomous machine vision" — show ~20–30 good parts, no defect examples, no integrator, 30–45 min setup | Good-only, zero defect imgs | — | Injection molding, general mfg | Direct | **Acquired by Siemens, Feb 2024** |
| **Allus AI** (YC F2025) | 1B-param manufacturing vision foundation model; NL inspection spec + few reference imgs, no per-defect training | Few/zero-shot (claims) | — | Manufacturing | Startup / pilots | Early; claims unverified — closest direct competitor |
| **Bucket Robotics** (YC S24) | Generates **synthetic defects from CAD** → zero real defect images needed | Synthetic / zero real | — | Manufacturing | Startup | Early; needs CAD |
| **ZetaMotion / ZELIA** (GA Jan 2026) | Trains from ~10 imgs via synthetic data + NL-orchestrated multi-agent | Few-shot + synthetic | — | Manufacturing | Startup | Early |

## Strategic read

1. **Dominant paradigm = supervised train-per-defect.** Pain is structural: real defects are rare, so collecting a balanced set takes weeks–months; **77% of AI-vision pilots stall at the pilot stage**; false positives are the #1 reason floors reject systems; every new SKU forces reprogramming.
2. **Zero-shot/few-shot frontier is VLM/foundation-model based.** Few-shot (5–40 imgs) is now table stakes; true zero-shot (Landing AI VisionAgent, ~79.7% F1) is emerging. Consolidation underway (Apple↩DarwinAI, Siemens↩Inspekto).
3. **Sales motion is enterprise/integrator-heavy**, almost no self-serve. Cameras $8k–15k; only public SaaS price = Averroes ~$1k–50k/mo.
4. **Accuracy bar:** Attribute-MSA ≥90% effectiveness / Kappa ≥0.75; automotive escape ≤25 PPM, world-class <10 PPM; overkill driven <2–3%. Trained ~99% MVTec-AD; zero-shot CLIP ~91–92%; GPT-4o ~75% MMAD.
5. **Market:** ~$16–23B (2025) → ~$42–69B (2034) at ~8–13% CAGR.

## Gaps Specto attacks

- **Cold-start** (zero defect images → NL spec, live day one).
- **Self-serve / SMB** (the entire market is quote-gated).
- **High-mix / reconfigure-by-prompt** (saved profiles, one-click line switch).
- **Software-only, BYO-camera** (no proprietary hardware).
- **Close the pilot→production gap** (visible flywheel: corrections → readiness → tuned per-profile model).

## Sources

Landing AI/VisionAgent: landing.ai/blog/what-is-agentic-object-detection · Instrumental: instrumental.com/product · Elementary $30M B: therobotreport.com/elementary-brings-in-30-million-in-series-b · Cognex In-Sight 2800: cognex.com (press-releases) · Keyence pricing: averroes.ai/blog/cognex-vs-keyence-vision-systems · Neurala L-DNN: neurala.com/tech · Averroes: averroes.ai · Overview.ai: overview.ai · Robovision: robovision.ai · Inspekto S70: automation.com/products/inspekto-releases-s70 · DarwinAI→Apple: techcrunch.com/2024/03/14 · Benchmarks (MVTec-AD): arxiv.org WinCLIP (2303.14814), AnomalyCLIP (2310.18961) · Complaints/pilot-stall: automotivemanufacturingsolutions.com, unitxlabs.com · Market size: precedenceresearch.com/machine-vision-market, fortunebusinessinsights.com
