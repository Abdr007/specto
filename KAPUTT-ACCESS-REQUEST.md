# Kaputt dataset — access request (ready to send)

**Why:** Kaputt (Amazon FTR + Oxford, ICCV 2025) is the target benchmark for the
retail-logistics direction — the *strongest, latest* real dataset for the domain,
and the one where SOTA is still only ~94% supervised / ~57% zero-shot. It's the
right yardstick for Specto's models. It is **gated**: access requires a request
form + accepting the licence.

## Access steps
1. Go to **https://www.kaputt-dataset.com** → "Download" / request-access form.
2. Submit the fields below.
3. Access instructions arrive by email after approval.

## Licence — READ BEFORE USING
**CC BY-NC-ND 4.0**, "education and scientific research in computer vision" only.
- ❌ **No commercial use** — cannot train a model we ship/sell on it.
- ❌ **No derivatives** redistribution.
- ✅ Fine for: **evaluating/benchmarking** Specto's models, internal research,
  reporting numbers. Use it to *measure* Specto, not to *train the production model*.
  (Production training must be on our own / commercially-licensed data — which is
  exactly the per-customer label-harvesting moat.)

## Form fields (fill/confirm before sending)
- **Name:** _<your full name>_
- **Title / role:** _<e.g. Founder / Researcher>_
- **Institution / organization:** _<your company or affiliation>_
- **Email:** xoheb@flash.trade  *(confirm this is the right one)*
- **Mailing address:** _<required by the form>_
- **Intended use (suggested wording):**
  > "Academic and research benchmarking of zero-shot and few-shot visual
  > anomaly-detection methods for retail-logistics inspection. We will use Kaputt
  > strictly to evaluate detector accuracy (AUROC / AP) under its non-commercial
  > research licence; no commercial deployment or redistribution."

## Other gated SOTA datasets worth requesting at the same time
- **MVTec AD 2 (2025)** — mvtec.com research datasets (form). Newer, harder MVTec.
- **Real-IAD (2024, CVPR)** — large multi-view real industrial AD; request via the
  authors' project page.
- **VisA** — open (Amazon, Apache-2.0-ish); no gate — can pull directly for the corpus.

> I can't submit these forms autonomously (they need your identity + acceptance of
> terms). Fill the blanks above and send; once Kaputt access lands I'll wire it into
> the benchmark harness (`sidecar/benchmark.py` already takes any MVTec-style dir).
