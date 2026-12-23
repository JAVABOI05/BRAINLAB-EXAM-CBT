import Link from "next/link";
import type { Metadata } from "next";

const siteUrl = "https://www.brainlabacademy.com.ng";
const pageUrl = `${siteUrl}/our-story`;

export const metadata: Metadata = {
  title: "The Story and Origins of BrainLab Academy",
  description:
    "Discover how BrainLab Academy began as a tutorial initiative in 2025 and developed into an EdTech platform through the vision and work of its development team.",
  alternates: { canonical: "/our-story" },
  openGraph: {
    title: "The Story and Origins of BrainLab Academy",
    description:
      "The journey from a WhatsApp and Telegram tutorial initiative to a dedicated Nigerian EdTech platform.",
    url: pageUrl,
    type: "article",
  },
};

const storyJsonLd = {
  "@context": "https://schema.org",
  "@type": "AboutPage",
  name: "The Story and Origins of BrainLab Academy",
  url: pageUrl,
  about: {
    "@type": "EducationalOrganization",
    name: "BrainLab Academy",
    url: siteUrl,
  },
};

const milestones = [
  {
    date: "Early 2025",
    title: "The tutorial initiative begins",
    body:
      "BrainLab Academy began as a joint tutorial initiative established by Jayeola Eniola Michael (Medic Phoenix), Aremu Francis Ayodeji (Prof Chemical), from Ibadan, Oyo State, and Shittu Gbenga. The early learning community operated through WhatsApp and Telegram.",
  },
  {
    date: "Late 2025",
    title: "The EdTech vision emerges",
    body:
      "The BrainLab Academy EdTech initiative emerged from the vision of Jayeola Eniola Michael, popularly known as Medic Phoenix, who conceived the idea of transforming the institution's existing tutorial-based educational activities into a dedicated digital learning platform.",
  },
  {
    date: "Early 2026",
    title: "The vision becomes a digital platform",
    body:
      "The vision progressed into technical execution through a collaborative effort involving Medic Phoenix and his two brothers, Jayeola Emmanuel Ayoola and Jayeola Ajibola Victor. Together, the trio undertook the development of the digital platform, translating the original concept into a technology-enabled educational environment.",
  },
];

export default function OurStoryPage() {
  return (
    <main id="main" className="public-surface min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070e1b] dark:text-slate-100">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(storyJsonLd).replace(/</g, "\\u003c") }}
      />
      <section className="relative overflow-hidden border-b border-slate-200 bg-white py-20 dark:border-slate-800 dark:bg-[#0a152b] sm:py-28">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(37,99,235,0.10),transparent_70%)]" />
        <div className="relative mx-auto max-w-4xl px-4 text-center sm:px-6">
          <p className="text-xs font-black uppercase tracking-[0.2em] text-blue-700 dark:text-cyan-400">Our story</p>
          <h1 className="mt-5 text-4xl font-black tracking-tight text-slate-950 dark:text-white sm:text-6xl">
            From a tutorial community to an EdTech platform.
          </h1>
          <p className="mx-auto mt-6 max-w-3xl text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
            BrainLab Academy&apos;s story has two connected chapters: the tutorial initiative that established the name, and the later vision to build a dedicated digital learning platform for students.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20">
        <div className="mb-10 max-w-3xl">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-blue-700 dark:text-cyan-400">The timeline</p>
          <h2 className="mt-3 text-3xl font-black tracking-tight text-slate-950 dark:text-white sm:text-4xl">How BrainLab Academy developed</h2>
          <p className="mt-4 leading-relaxed text-slate-600 dark:text-slate-300">
            The evolution of BrainLab Academy&apos;s EdTech platform represents a significant expansion of its educational capabilities and marks a new chapter in the institution&apos;s development. The account recognises the tutorial initiative&apos;s origins while clearly explaining the later EdTech vision and collaborative execution.
          </p>
        </div>
        <ol className="space-y-5">
          {milestones.map((item, index) => (
            <li key={item.date} className="grid gap-4 rounded-3xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0a152b] sm:grid-cols-[150px_1fr] sm:p-8">
              <div>
                <span className="inline-flex rounded-full bg-blue-50 px-3 py-1.5 text-xs font-black text-blue-800 dark:bg-blue-950 dark:text-cyan-300">{item.date}</span>
                <p className="mt-3 text-xs font-bold uppercase tracking-wider text-slate-400">Chapter 0{index + 1}</p>
              </div>
              <div>
                <h3 className="text-xl font-black text-slate-950 dark:text-white">{item.title}</h3>
                <p className="mt-3 text-sm leading-7 text-slate-600 dark:text-slate-300">{item.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-y border-slate-200 bg-white py-16 dark:border-slate-800 dark:bg-[#0a152b]">
        <div className="mx-auto grid max-w-5xl gap-8 px-4 sm:px-6 md:grid-cols-2">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-blue-700 dark:text-cyan-400">The original tutorial initiative</p>
            <h2 className="mt-3 text-2xl font-black text-slate-950 dark:text-white">Three original stakeholders</h2>
            <p className="mt-3 text-sm leading-7 text-slate-600 dark:text-slate-300">
              The 2025 tutorial initiative was established jointly by Jayeola Eniola Michael, Aremu Francis Ayodeji (Prof Chemical), from Ibadan, Oyo State, and Shittu Gbenga. Their role belongs to the origin story of the tutorial operation.
            </p>
          </div>
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-blue-700 dark:text-cyan-400">The EdTech platform</p>
            <h2 className="mt-3 text-2xl font-black text-slate-950 dark:text-white">A distinct development chapter</h2>
            <p className="mt-3 text-sm leading-7 text-slate-600 dark:text-slate-300">
              The later EdTech concept was originated by Medic Phoenix and developed collaboratively by him and his brothers, Jayeola Emmanuel Ayoola and Jayeola Ajibola Victor. The development team is recognised on its own page.
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-4 py-16 text-center sm:px-6">
        <h2 className="text-2xl font-black text-slate-950 dark:text-white sm:text-3xl">Meet the people behind the EdTech platform</h2>
        <p className="mx-auto mt-3 max-w-2xl text-sm leading-6 text-slate-600 dark:text-slate-300">
          Learn about the person who originated the EdTech vision and the brothers who collaborated on its execution.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Link href="/founder/medic-phoenix" className="rounded-xl bg-[#1356E8] px-5 py-3 text-sm font-bold text-white hover:bg-blue-700">Medic Phoenix</Link>
          <Link href="/development-team" className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800">Development team</Link>
          <Link href="/about" className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800">About BrainLab</Link>
        </div>
      </section>
    </main>
  );
}
