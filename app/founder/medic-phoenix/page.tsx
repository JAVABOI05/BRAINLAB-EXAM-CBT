import Link from "next/link";
import type { Metadata } from "next";

const siteUrl = "https://www.brainlabacademy.com.ng";
const profileUrl = `${siteUrl}/founder/medic-phoenix`;

export const metadata: Metadata = {
  title: "Jayeola Eniola Michael (Medic Phoenix) – BrainLab Academy",
  description:
    "Meet Jayeola Eniola Michael, known as Medic Phoenix, the originator of the vision to expand BrainLab Academy into a dedicated EdTech platform.",
  alternates: { canonical: "/founder/medic-phoenix" },
  openGraph: {
    title: "Jayeola Eniola Michael (Medic Phoenix) | BrainLab Academy",
    description:
      "The story and EdTech contribution of Jayeola Eniola Michael, popularly known as Medic Phoenix.",
    url: profileUrl,
    type: "profile",
  },
};

const personJsonLd = {
  "@context": "https://schema.org",
  "@type": "Person",
  name: "Jayeola Eniola Michael",
  alternateName: "Medic Phoenix",
  url: profileUrl,
  description:
    "Jayeola Eniola Michael, popularly known as Medic Phoenix, originated the idea to expand BrainLab Academy into a dedicated EdTech platform in late 2025 and collaborated in its development in early 2026.",
  worksFor: {
    "@type": "EducationalOrganization",
    name: "BrainLab Academy",
    url: siteUrl,
  },
};

export default function MedicPhoenixProfilePage() {
  return (
    <main id="main" className="public-surface min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070e1b] dark:text-slate-100">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(personJsonLd).replace(/</g, "\\u003c") }}
      />
      <section className="border-b border-slate-200 bg-white py-20 dark:border-slate-800 dark:bg-[#0a152b] sm:py-28">
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-blue-700 dark:text-cyan-400">EdTech vision originator</p>
          <h1 className="mt-4 text-4xl font-black tracking-tight text-slate-950 dark:text-white sm:text-6xl">Jayeola Eniola Michael</h1>
          <p className="mt-3 text-xl font-bold text-blue-700 dark:text-cyan-300">Known as Medic Phoenix</p>
          <p className="mt-6 max-w-3xl text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
            Jayeola Eniola Michael, popularly known as Medic Phoenix, originated the idea to expand BrainLab Academy from its tutorial roots into a dedicated EdTech platform.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-4xl space-y-10 px-4 py-16 sm:px-6 sm:py-20">
        <article>
          <h2 className="text-2xl font-black text-slate-950 dark:text-white">The evolution of BrainLab Academy's EdTech platform</h2>
          <p className="mt-4 text-sm leading-7 text-slate-600 dark:text-slate-300">
            The BrainLab Academy EdTech initiative emerged from the vision of Jayeola Eniola Michael, popularly known as Medic Phoenix, who conceived the idea of transforming the institution's existing tutorial-based educational activities into a dedicated digital learning platform in late 2025.
          </p>
          <p className="mt-4 text-sm leading-7 text-slate-600 dark:text-slate-300">
            In early 2026, the vision progressed into technical execution through a collaborative effort involving Medic Phoenix and his two brothers, Jayeola Emmanuel Ayoola and Jayeola Ajibola Victor.
          </p>
          <p className="mt-4 text-sm leading-7 text-slate-600 dark:text-slate-300">
            Together, the trio undertook the development of the digital platform, translating the original concept into a technology-enabled educational environment. This development represented a significant expansion of BrainLab Academy's educational capabilities and marked a new chapter in its evolution.
          </p>
        </article>
        <article className="rounded-3xl border border-blue-100 bg-blue-50/70 p-6 dark:border-blue-900/60 dark:bg-blue-950/30 sm:p-8">
          <h2 className="text-xl font-black text-slate-950 dark:text-white">A collaborative build</h2>
          <p className="mt-3 text-sm leading-7 text-slate-700 dark:text-slate-300">
            The EdTech idea originated with Medic Phoenix, while its technical execution was collaborative. BrainLab Academy recognises the contributions of Jayeola Emmanuel Ayoola and Jayeola Ajibola Victor as part of the development team.
          </p>
          <Link href="/development-team" className="mt-5 inline-flex text-sm font-bold text-blue-700 hover:underline dark:text-cyan-300">Meet the development team →</Link>
        </article>
        <article>
          <h2 className="text-2xl font-black text-slate-950 dark:text-white">About this profile</h2>
          <p className="mt-4 text-sm leading-7 text-slate-600 dark:text-slate-300">
            This page records the verified contribution currently established in BrainLab Academy's history. Further biographical details, education, professional experience, public work and individual achievements will be added after they have been supplied and verified.
          </p>
        </article>
        <div className="border-t border-slate-200 pt-6 dark:border-slate-800">
          <Link href="/our-story" className="text-sm font-bold text-blue-700 hover:underline dark:text-cyan-300">Read the full BrainLab Academy story →</Link>
        </div>
      </section>
    </main>
  );
}
