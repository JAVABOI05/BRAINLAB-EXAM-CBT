import Link from "next/link";
import type { Metadata } from "next";

const siteUrl = "https://www.brainlabacademy.com.ng";
const pageUrl = `${siteUrl}/development-team`;

export const metadata: Metadata = {
  title: "BrainLab Academy EdTech Development Team",
  description:
    "Meet the three-person team that collaborated to execute and develop BrainLab Academy's EdTech platform vision in 2026.",
  alternates: { canonical: "/development-team" },
  openGraph: {
    title: "BrainLab Academy EdTech Development Team",
    description:
      "Recognising Medic Phoenix, Jayeola Emmanuel Ayoola and Jayeola Ajibola Victor for their collaborative work on the EdTech platform.",
    url: pageUrl,
    type: "website",
  },
};

const people = [
  {
    name: "Jayeola Eniola Michael",
    knownAs: "Medic Phoenix",
    contribution: "Originated the idea to expand BrainLab Academy into a dedicated EdTech platform and collaborated in its execution and development.",
    href: "/founder/medic-phoenix",
  },
  {
    name: "Jayeola Emmanuel Ayoola",
    knownAs: "Development team",
    contribution: "Collaborated with Medic Phoenix and Jayeola Ajibola Victor on the execution and development of the EdTech platform in early 2026.",
    href: undefined,
  },
  {
    name: "Jayeola Ajibola Victor",
    knownAs: "Development team",
    contribution: "Collaborated with Medic Phoenix and Jayeola Emmanuel Ayoola on the execution and development of the EdTech platform in early 2026.",
    href: undefined,
  },
];

const teamJsonLd = {
  "@context": "https://schema.org",
  "@type": "AboutPage",
  name: "BrainLab Academy EdTech Development Team",
  url: pageUrl,
  mainEntity: {
    "@type": "ItemList",
    itemListElement: people.map((person, index) => ({
      "@type": "ListItem",
      position: index + 1,
      item: {
        "@type": "Person",
        name: person.name,
        description: person.contribution,
        worksFor: {
          "@type": "EducationalOrganization",
          name: "BrainLab Academy",
          url: siteUrl,
        },
        ...(person.href ? { url: `${siteUrl}${person.href}` } : {}),
      },
    })),
  },
};

export default function DevelopmentTeamPage() {
  return (
    <main id="main" className="public-surface min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070e1b] dark:text-slate-100">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(teamJsonLd).replace(/</g, "\\u003c") }}
      />
      <section className="border-b border-slate-200 bg-white py-20 dark:border-slate-800 dark:bg-[#0a152b] sm:py-24">
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-blue-700 dark:text-cyan-400">People behind the platform</p>
          <h1 className="mt-4 text-4xl font-black tracking-tight text-slate-950 dark:text-white sm:text-6xl">The EdTech development team</h1>
          <p className="mt-6 max-w-3xl text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
            BrainLab Academy&apos;s EdTech platform vision was originated by Medic Phoenix and executed through the collaborative work of three brothers in early 2026.
          </p>
        </div>
      </section>
      <section className="mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20">
        <div className="grid gap-5 md:grid-cols-3">
          {people.map((person) => (
            <article key={person.name} className="rounded-3xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0a152b] sm:p-7">
              <p className="text-xs font-black uppercase tracking-wider text-blue-700 dark:text-cyan-400">{person.knownAs}</p>
              <h2 className="mt-3 text-xl font-black text-slate-950 dark:text-white">{person.name}</h2>
              <p className="mt-4 text-sm leading-7 text-slate-600 dark:text-slate-300">{person.contribution}</p>
              {person.href ? <Link href={person.href} className="mt-5 inline-flex text-sm font-bold text-blue-700 hover:underline dark:text-cyan-300">View profile →</Link> : null}
            </article>
          ))}
        </div>
        <p className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 text-sm leading-7 text-slate-600 dark:border-slate-800 dark:bg-[#0a152b] dark:text-slate-300">
          Individual technical responsibilities, professional backgrounds and project contributions will be described in greater detail as each team member&apos;s information is collected and verified. This page does not assign unconfirmed job titles or claim that one person built the platform alone.
        </p>
        <div className="mt-8 border-t border-slate-200 pt-6 dark:border-slate-800">
          <Link href="/our-story" className="text-sm font-bold text-blue-700 hover:underline dark:text-cyan-300">Read the BrainLab Academy origin story →</Link>
        </div>
      </section>
    </main>
  );
}
