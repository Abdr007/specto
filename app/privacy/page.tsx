import Link from "next/link";

export const metadata = { title: "Privacy — Specto" };

export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-12">
      <Link href="/" className="readout hover:text-neutral-300">← Specto</Link>
      <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-neutral-100">Privacy</h1>
      <p className="mt-1 text-sm text-neutral-500">What we store, why, and how to remove it.</p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-neutral-300">
        <Section title="What we store">
          The images you inspect, the instructions and known-good samples you provide, your
          corrections (which findings were real vs. false alarms), your presets, and the models trained
          from them. If you create an account, your email and a hashed password. Each account&apos;s data
          is isolated — no one else can see yours.
        </Section>
        <Section title="Why">
          To run an inspection, to show your past work, and to train a detector that gets better at your
          specific items. Your corrections improve only your own models, not anyone else&apos;s.
        </Section>
        <Section title="What we don't do">
          We don&apos;t sell your data, and we don&apos;t use your images to train models for other accounts.
        </Section>
        <Section title="Inspection providers">
          Zero-shot and few-shot inspections are run through a vision model provider (Anthropic). Images
          you submit for those inspections are sent to that provider to produce the result. Trained-model
          inspections run on your own fitted detector and are not sent to the provider.
        </Section>
        <Section title="Deleting your data">
          You can delete everything at any time. Signed in, choose <span className="text-neutral-100">Delete</span> in
          the top bar — it erases your images, presets, corrections, trained models, and the account
          itself, immediately and permanently.
        </Section>
        <Section title="Contact">
          Questions about your data? Reach the team at the address on our site.
        </Section>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="readout">{title}</h2>
      <p className="mt-2">{children}</p>
    </section>
  );
}
