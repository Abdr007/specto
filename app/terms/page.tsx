import Link from "next/link";

export const metadata = { title: "Terms — Specto" };

export default function Terms() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-12">
      <Link href="/" className="readout hover:text-neutral-300">← Specto</Link>
      <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-neutral-100">Terms of use</h1>
      <p className="mt-1 text-sm text-neutral-500">The short version, in plain language.</p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-neutral-300">
        <Section title="What Specto is">
          A tool that inspects images for defects and learns from your corrections. It assists human
          judgment — it is not a guarantee. Don&apos;t rely on it as the sole check for safety-critical
          decisions.
        </Section>
        <Section title="Your content">
          You keep ownership of the images and data you upload. You grant Specto permission to process
          them to provide the service (run inspections, store your work, train your detectors).
        </Section>
        <Section title="Acceptable use">
          Inspect images you have the right to use. Don&apos;t upload unlawful content, and don&apos;t try to
          overload or abuse the service. Usage limits apply per account.
        </Section>
        <Section title="Availability">
          The service is provided as-is, without warranty. We may change or pause features as the product
          evolves.
        </Section>
        <Section title="Ending your use">
          You can delete your account and data at any time from the top bar. That removes your access and
          your stored content.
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
