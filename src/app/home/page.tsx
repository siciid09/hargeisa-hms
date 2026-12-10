import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { Ambulance, MapPin, Phone, Plus } from 'lucide-react';
import { CONTACT, FACTS, FAQS, HOURS, ON_SITE, SYSTEM_TOOLS, VISIT_STEPS } from './content';
import { BookingForm, LiveStatus, ServicesIndex, SiteHeader, TextLink } from './home-client';
import s from './home.module.css';

// Headings use the serif stack in home.module.css (--serif: Georgia). No Google font is fetched, so the page also builds offline.

export const metadata: Metadata = {
  title: 'Hargeisa Group Hospital | Public care for Hargeisa since 1953',
  description:
    "Somaliland's largest public hospital: 24-hour emergency care, maternity, surgery, children's health, specialist clinics, laboratory and imaging in Hargeisa.",
};

export default function HomePage() {
  return (
    <div className={s.page} id="top">
      <a href="#main" className={s.skip}>Skip to content</a>

      <div className={s.topbar}>
        <div className={s.topbarInner}>
          <span className={s.topbarEm}>
            <span className={s.pulse} aria-hidden="true" /> Emergency department open 24 hours, every day of the year
          </span>
          <span className={s.topbarRight}>
            <a href={CONTACT.phoneHref}><Phone size={14} /> {CONTACT.phone}</a>
            <span className={s.topbarSep} aria-hidden="true" />
            <span><MapPin size={14} /> {CONTACT.address}</span>
          </span>
        </div>
      </div>

      <SiteHeader />

      <main id="main">
        {/* ------------------------------------------------------------ hero */}
        <section className={s.hero}>
          <div className={s.heroCopy}>
            <p className={s.kicker}>Est. 1953 &nbsp;·&nbsp; Public referral hospital &nbsp;·&nbsp; Hargeisa</p>
            <h1 className={s.heroTitle}>
              Care that has served Hargeisa <em>since&nbsp;1953.</em>
            </h1>
            <p className={s.heroLede}>
              The largest public hospital in Somaliland. Four hundred beds, an emergency department that never
              closes, and specialists in maternity, surgery, children&rsquo;s health and more, under one roof.
            </p>
            <div className={s.heroActions}>
              <a href="#book" className={s.btnPrimary}>Book a clinic visit</a>
              <TextLink href="#services">Find a department</TextLink>
            </div>
            <LiveStatus />
          </div>

          <figure className={s.heroFigure}>
            <div className={s.heroFrame}>
              <Image
                src="/login-healthcare.jpg"
                alt="A nurse in blue scrubs goes through results on a tablet with a seated patient."
                fill
                preload
                sizes="(max-width: 900px) 100vw, 44vw"
                className={s.heroImg}
              />
              <span className={s.heroStamp} aria-hidden="true">
                <Image src="/logo.png" alt="" width={1263} height={1246} sizes="64px" />
              </span>
            </div>
            <figcaption>
              <span>Fig. 1</span> Going through results at the bedside. Your file now follows you from ward to ward.
            </figcaption>
          </figure>
        </section>

        {/* ----------------------------------------------------------- facts */}
        <section className={s.facts} aria-label="The hospital in numbers">
          <ul>
            {FACTS.map((f) => (
              <li key={f.label}>
                <strong>{f.value}</strong>
                <span>{f.label}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* -------------------------------------------------------- services */}
        <section className={s.section} id="services" aria-labelledby="services-title">
          <div className={s.sectionHead}>
            <p className={s.label}><span>01</span> Departments</p>
            <div>
              <h2 id="services-title" className={s.h2}>Fourteen services, <em>one front door.</em></h2>
              <p className={s.sectionIntro}>
                Start at reception and we will send you to the right place. Here is what the hospital offers today,
                and when each service is available.
              </p>
            </div>
          </div>
          <ServicesIndex />
        </section>

        {/* ----------------------------------------------------------- visit */}
        <section className={`${s.section} ${s.visit}`} id="visit" aria-labelledby="visit-title">
          <div className={s.sectionHead}>
            <p className={s.label}><span>02</span> Your visit</p>
            <div>
              <h2 id="visit-title" className={s.h2}>What happens when you <em>come in.</em></h2>
              <p className={s.sectionIntro}>
                For clinics and check-ups. In an emergency, go straight to the emergency department: you will be seen
                without registering first.
              </p>
            </div>
          </div>
          <ol className={s.steps}>
            {VISIT_STEPS.map((step, i) => (
              <li key={step.title}>
                <span className={s.stepNo}>{i + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* ------------------------------------------------------ technology */}
        <section className={s.tech} id="technology" aria-labelledby="tech-title">
          <div className={s.techInner}>
            <div className={s.techHead}>
              <p className={`${s.label} ${s.labelLight}`}><span>03</span> Technology &amp; tools</p>
              <h2 id="tech-title" className={s.h2}>
                One record, from the front desk <em>to the pharmacy counter.</em>
              </h2>
              <p className={s.techLede}>
                HGH runs its daily work on a single hospital system, built around our own wards and staff. For
                patients it means fewer lost papers, telling your story once, and results that reach the doctor
                without anyone walking them across the compound.
              </p>
            </div>

            <div className={s.techGrid}>
              <ul className={s.toolList}>
                {SYSTEM_TOOLS.map((t, i) => (
                  <li key={t.title}>
                    <span>{String(i + 1).padStart(2, '0')}</span>
                    <h3>{t.title}</h3>
                    <p>{t.body}</p>
                  </li>
                ))}
              </ul>

              <figure className={s.ticket} aria-label="Example of one visit as the hospital system records it">
                <div className={s.ticketHead}>
                  <span>HGH · Visit record</span>
                  <span>Example</span>
                </div>
                <div className={s.ticketId}>
                  <span>Patient no.</span>
                  <strong>HGH-0000-000</strong>
                </div>
                <ol className={s.timeline}>
                  <li><time>08:12</time><div><b>Registered</b><span>Reception, main gate</span></div></li>
                  <li><time>08:20</time><div><b>Checked by nurse</b><span>Queue number 14, standard</span></div></li>
                  <li><time>09:05</time><div><b>Seen in clinic</b><span>Internal medicine</span></div></li>
                  <li><time>09:11</time><div><b>Blood test ordered</b><span>Sent to laboratory</span></div></li>
                  <li><time>10:02</time><div><b>Result on file</b><span>Doctor notified</span></div></li>
                  <li className={s.timelineLast}><time>10:20</time><div><b>Medicine dispensed</b><span>Checked against allergies</span></div></li>
                </ol>
                <figcaption>Illustration of one morning&rsquo;s visit. Not a real patient.</figcaption>
              </figure>
            </div>

            <div className={s.onSite}>
              <span>On site</span>
              <ul>
                {ON_SITE.map((x) => <li key={x}>{x}</li>)}
              </ul>
            </div>
          </div>
        </section>

        {/* -------------------------------------------------------- patients */}
        <section className={s.section} id="patients" aria-labelledby="patients-title">
          <div className={s.sectionHead}>
            <p className={s.label}><span>04</span> Patients &amp; visitors</p>
            <div>
              <h2 id="patients-title" className={s.h2}>Good to know <em>before you come.</em></h2>
            </div>
          </div>

          <div className={s.infoGrid}>
            <article className={s.infoCol}>
              <h3>What to bring</h3>
              <ul className={s.ticks}>
                <li>An ID card or passport</li>
                <li>Earlier prescriptions, letters and test results</li>
                <li>The medicines you take now, or a list of them</li>
                <li>A phone number we can reach you on</li>
              </ul>
            </article>
            <article className={s.infoCol}>
              <h3>Visiting the wards</h3>
              <p className={s.infoBig}>
                Every day
                {HOURS.visiting.map((v) => <span key={v.open}>{v.open} – {v.close}</span>)}
              </p>
              <p>Please keep to two visitors at a bed, so patients can rest. Wash or sanitise your hands on the way in and out of every ward.</p>
            </article>
            <article className={s.infoCol}>
              <h3>Paying for care</h3>
              <p>
                HGH is a public hospital under the Ministry of Health Development. Where a test or medicine has a fee,
                the billing desk tells you the amount before you pay, and gives you a receipt.
              </p>
              <p>Covered by insurance? Bring your card to reception on your first visit.</p>
            </article>
          </div>

          <div className={s.faq}>
            <h3 className={s.faqTitle}>Questions we hear every day</h3>
            {FAQS.map((f) => (
              <details key={f.q} className={s.faqItem}>
                <summary>
                  {f.q}
                  <Plus size={18} aria-hidden="true" />
                </summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* ------------------------------------------------------- emergency */}
        <section className={s.emergency} id="emergency" aria-labelledby="em-title">
          <div className={s.emergencyInner}>
            <Ambulance size={40} strokeWidth={1.6} aria-hidden="true" />
            <div>
              <h2 id="em-title">Emergency? Don&rsquo;t book. <em>Come straight in.</em></h2>
              <p>The emergency department is open around the clock. You will be seen in order of how serious things are, not when you arrived.</p>
            </div>
            <a href={CONTACT.phoneHref} className={s.emergencyCall}>
              <Phone size={18} /> {CONTACT.phone}
            </a>
          </div>
        </section>

        {/* ----------------------------------------------------------- book */}
        <section className={`${s.section} ${s.book}`} id="book" aria-labelledby="book-title">
          <div className={s.bookIntro}>
            <p className={s.label}><span>05</span> Appointments</p>
            <h2 id="book-title" className={s.h2}>Book a <em>clinic visit.</em></h2>
            <p className={s.sectionIntro}>
              Fill this in and send it as a text. Reception will reply with a day and time. Clinics run {HOURS.outpatient.label}.
            </p>
            <p className={s.bookAlt}>
              Prefer to talk? Call <a href={CONTACT.phoneHref}>{CONTACT.phone}</a>
            </p>
          </div>
          <BookingForm />
        </section>

        {/* ---------------------------------------------------------- about */}
        <section className={`${s.section} ${s.about}`} id="about" aria-labelledby="about-title">
          <p className={s.label}><span>06</span> About HGH</p>
          <div className={s.aboutGrid}>
            <h2 id="about-title" className={s.aboutQuote}>
              Our work is simple to say and hard to do: <em>good care for everyone who comes through the gate.</em>
            </h2>
            <div className={s.aboutText}>
              <p>
                Hargeisa Group Hospital opened in 1953 and is today the main public referral hospital for the city and the
                region around it. Patients are sent here from health centres and smaller hospitals when they need a
                specialist, an operation or a bed.
              </p>
              <p>
                In 2013 the European Union funded a rehabilitation of the hospital and a master plan for the site, bringing
                departments closer together and separating critical areas. The move to digital records continues that work.
              </p>
              <dl className={s.aboutMeta}>
                <div><dt>Funded by</dt><dd>Government of Somaliland</dd></div>
                <div><dt>Type</dt><dd>General &amp; referral</dd></div>
                <div><dt>Location</dt><dd>{CONTACT.address}</dd></div>
              </dl>
            </div>
          </div>
        </section>
      </main>

      {/* ------------------------------------------------------------ footer */}
      <footer className={s.footer}>
        <div className={s.footerInner}>
          <div className={s.footerBrand}>
            <Image src="/logo.png" alt="" width={1263} height={1246} sizes="56px" />
            <div>
              <strong>Hargeisa Group Hospital</strong>
              <span>Isbitaalka Guud ee Hargeysa</span>
            </div>
          </div>
          <nav className={s.footerCols} aria-label="Footer">
            <div>
              <h2>Visit</h2>
              <a href="#services">Departments</a>
              <a href="#visit">Your visit</a>
              <a href="#patients">Patients &amp; visitors</a>
              <a href="#book">Book a visit</a>
            </div>
            <div>
              <h2>Hospital</h2>
              <a href="#about">About HGH</a>
              <a href="#technology">Technology</a>
              <Link href="/">Staff sign-in</Link>
            </div>
            <div>
              <h2>Contact</h2>
              <a href={CONTACT.phoneHref}>{CONTACT.phone}</a>
              <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>
              <span>{CONTACT.address}</span>
            </div>
          </nav>
        </div>
        <div className={s.footerBase}>
          <span>© {new Date().getFullYear()} Hargeisa Group Hospital</span>
          <span>A public hospital under the Ministry of Health Development</span>
        </div>
      </footer>
    </div>
  );
}
