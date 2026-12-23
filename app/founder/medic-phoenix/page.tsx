import Link from "next/link";
import Image from "next/image";
import type { Metadata } from "next";

const siteUrl = "https://www.brainlabacademy.com.ng";
const profileUrl = `${siteUrl}/founder/medic-phoenix`;

export const metadata: Metadata = {
  title: "Medic Phoenix (Jayeola Eniola Michael) – BrainLab Academy",
  description:
    "Discover the journey of Medic Phoenix, the public name of Jayeola Eniola Michael: University of Ilorin medical student, innovator and originator of BrainLab Academy's EdTech vision.",
  alternates: { canonical: "/founder/medic-phoenix" },
  openGraph: {
    title: "Medic Phoenix (Jayeola Eniola Michael) | BrainLab Academy",
    description:
      "The educational journey, ideas and BrainLab Academy contributions of Medic Phoenix.",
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
    "Medic Phoenix is the public name of Jayeola Eniola Michael, a medical student at the University of Ilorin and the originator of the vision to expand BrainLab Academy into a dedicated EdTech platform.",
  homeLocation: {
    "@type": "Place",
    name: "Ibadan, Oyo State, Nigeria",
  },
  affiliation: {
    "@type": "EducationalOrganization",
    name: "BrainLab Academy",
    url: siteUrl,
  },
  knowsAbout: [
    "Medicine and surgery",
    "Science education",
    "Educational innovation",
    "Learning and teaching",
    "Website development",
  ],
};

export default function MedicPhoenixProfilePage() {
  return (
    <main id="main" className="public-surface min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070e1b] dark:text-slate-100">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(personJsonLd).replace(/</g, "\\u003c") }}
      />

      <section className="border-b border-slate-200 bg-white py-20 dark:border-slate-800 dark:bg-[#0a152b] sm:py-28">
        <div className="mx-auto grid max-w-5xl items-center gap-10 px-4 sm:px-6 md:grid-cols-[1fr_240px]">
          <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-blue-700 dark:text-cyan-400">
            BrainLab Academy · Founding EdTech vision
          </p>
          <h1 className="mt-4 text-5xl font-black tracking-tight text-slate-950 dark:text-white sm:text-7xl">
            Medic Phoenix
          </h1>
          <p className="mt-3 text-xl font-bold text-blue-700 dark:text-cyan-300">
            Jayeola Eniola Michael
          </p>
          <p className="mt-6 max-w-3xl text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
            Medical student at the University of Ilorin, innovator and education enthusiast from Ibadan, Oyo State, Nigeria. He originated the vision to expand BrainLab Academy into a dedicated digital learning platform.
          </p>
          <div className="mt-8 flex flex-wrap gap-2 text-xs font-semibold">
            <span className="rounded-full bg-blue-50 px-3 py-2 text-blue-800 dark:bg-blue-950/60 dark:text-cyan-200">Medicine and Surgery</span>
            <span className="rounded-full bg-blue-50 px-3 py-2 text-blue-800 dark:bg-blue-950/60 dark:text-cyan-200">Educational Innovation</span>
            <span className="rounded-full bg-blue-50 px-3 py-2 text-blue-800 dark:bg-blue-950/60 dark:text-cyan-200">Science Education</span>
          </div>
          </div>
          <div className="mx-auto w-full max-w-[240px overflow-hidden rounded-3xl border border-slate-200 shadow-xl dark:border-slate-700">
            <Image
              src="/images/medic-phoenix.jpg"
              alt="Medic Phoenix, Jayeola Eniola Michael"
              width={200}
              height={283}
              priority
              className="h-auto w-full object-cover"
            />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-5xl space-y-14 px-4 py-16 sm:px-6 sm:py-20">
        <article>
          <h2 className="text-2xl font-black text-slate-950 dark:text-white">About Medic Phoenix</h2>
          <div className="mt-5 max-w-4xl space-y-4 text-sm leading-7 text-slate-600 dark:text-slate-300 sm:text-base">
            <p>
              Jayeola Eniola Michael, publicly recognised as <strong className="text-slate-900 dark:text-white">Medic Phoenix</strong>, is a Nigerian medical student, innovator and education enthusiast from Ibadan, Oyo State. He is currently studying Medicine and Surgery at the University of Ilorin.
            </p>
            <p>
              His interests span medicine, science, education and technology. He is drawn to reading, teaching, drawing and developing ideas that address practical problems. He is also building his knowledge of website development.
            </p>
            <p>
              Michael attended Pearl College, Ibadan, and Bishop Phillips Academy, Iwo Road, Ibadan. During his secondary school years, he served as Senior Prefect and received academic awards and recognitions.
            </p>
          </div>
        </article>

        <article>
          <h2 className="text-2xl font-black text-slate-950 dark:text-white">Education and personal journey</h2>
          <div className="mt-5 max-w-4xl space-y-4 text-sm leading-7 text-slate-600 dark:text-slate-300 sm:text-base">
            <p>
              His path to medical school included challenges familiar to many students navigating Nigeria&apos;s university admission process. After sitting the Unified Tertiary Matriculation Examination (UTME) twice and spending a year waiting before gaining admission, he developed a deeper appreciation of the uncertainty and persistence involved in pursuing higher education.
            </p>
            <p>
              That experience strengthened his desire to help other students access useful guidance, effective learning resources and the support they need to pursue their academic goals. He considers gaining admission to study Medicine and Surgery one of his most significant personal accomplishments so far.
            </p>
            <p>
              Michael also identifies his family and upbringing as important influences on his outlook, determination and approach to life&apos;s challenges.
            </p>
          </div>
        </article>

        <article>
          <h2 className="text-2xl font-black text-slate-950 dark:text-white">The evolution of BrainLab Academy&apos;s EdTech platform</h2>
          <div className="mt-5 max-w-4xl space-y-4 text-sm leading-7 text-slate-600 dark:text-slate-300 sm:text-base">
            <p>
              BrainLab Academy began in early 2025 as a tutorial initiative established by Jayeola Eniola Michael (Medic Phoenix), Aremu Francis Ayodeji (Prof Chemical) and Shittu Gbenga. The original tutorial activities operated through WhatsApp and Telegram.
            </p>
            <p>
              The BrainLab Academy EdTech initiative emerged from Michael&apos;s vision in late 2025. He conceived the idea of transforming the institution&apos;s existing tutorial-based educational activities into a dedicated digital learning platform.
            </p>
            <p>
              In early 2026, the vision progressed into technical execution through a collaborative effort involving Medic Phoenix and his two brothers, Jayeola Emmanuel Ayoola and Jayeola Ajibola Victor.
            </p>
            <p>
              Together, the trio undertook the development of the digital platform, translating the original concept into a technology-enabled educational environment. This development represented a significant expansion of BrainLab Academy&apos;s educational capabilities and marked a new chapter in its evolution.
            </p>
            <p>
              For Michael, BrainLab Academy is an opportunity to combine his interest in teaching with innovation and to help students access the guidance and resources that can support their academic progress.
            </p>
          </div>
        </article>

        <article>
          <h2 className="text-2xl font-black text-slate-950 dark:text-white">Interests, values and future ambitions</h2>
          <div className="mt-5 max-w-4xl space-y-4 text-sm leading-7 text-slate-600 dark:text-slate-300 sm:text-base">
            <p>
              Beyond medicine and education, Michael has a strong interest in agriculture, inspired by his father. His wider interests include science, technology, teaching and creative work.
            </p>
            <p>
              He describes the phoenix as a symbol of hope and a source of motivation when circumstances become difficult. His personal definition of success is achieving the goals he sets his mind to.
            </p>
            <p>
              Looking ahead, he hopes to build a career that brings together medical practice, educational development and agriculture. He is also interested in the possibility of pursuing doctoral-level study connected to education.
            </p>
          </div>
        </article>

        <article className="rounded-3xl border border-blue-100 bg-blue-50/70 p-6 dark:border-blue-900/60 dark:bg-blue-950/30 sm:p-8">
          <h2 className="text-xl font-black text-slate-950 dark:text-white">A collaborative digital platform</h2>
          <p className="mt-3 text-sm leading-7 text-slate-700 dark:text-slate-300">
            The vision for BrainLab Academy&apos;s EdTech platform originated with Medic Phoenix. Its technical execution and development were collaborative efforts involving Jayeola Emmanuel Ayoola and Jayeola Ajibola Victor.
          </p>
          <Link href="/development-team" className="mt-5 inline-flex text-sm font-bold text-blue-700 hover:underline dark:text-cyan-300">
            Meet the development team →
          </Link>
        </article>

        <div className="border-t border-slate-200 pt-6 dark:border-slate-800">
          <Link href="/our-story" className="text-sm font-bold text-blue-700 hover:underline dark:text-cyan-300">
            Read the full BrainLab Academy story →
          </Link>
        </div>
      </section>
    </main>
  );
}
