
"use client";

import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import {
  UserRound,
  Phone,
  Mail,
  Globe,
  MapPin,
  BriefcaseBusiness,
  GraduationCap,
  Award,
  Code2,
  FolderKanban,
  Target,
  Languages,
  Sparkles,
  ImagePlus,
  Download,
  LoaderCircle,
  X,
  Building2,
  Palette,
  Users,
  Camera,
  Megaphone,
  Lightbulb,
  FileText,
  Printer,
  CheckCircle2,
  ExternalLink,
} from "lucide-react";

// --------------------------------------------------
// LIKENEW BRAND-INSPIRED PALETTE
// --------------------------------------------------

const BRAND = {
  primary: "#65439A",
  secondary: "#8B6BB5",
  dark: "#30263B",
  light: "#F2EDF8",
  lighter: "#F9F7FC",
  border: "#E5DDEE",
  text: "#37313E",
  muted: "#777080",
  white: "#FFFFFF",
};

// --------------------------------------------------
// CV CONTENT
// --------------------------------------------------

const competencies = [
  {
    title: "MARKETING STRATEGY & MANAGEMENT",
    icon: Target,
    items: [
      "Marketing planning and campaign coordination",
      "Brand development and positioning",
      "Marketing and sales support",
      "Customer acquisition and engagement",
      "Market research and competitor awareness",
      "Marketing performance monitoring",
    ],
  },
  {
    title: "DIGITAL MARKETING & SOCIAL MEDIA",
    icon: Megaphone,
    items: [
      "Social media strategy and management",
      "Digital advertising and campaign support",
      "Content planning and publishing",
      "Audience engagement and community management",
      "Digital branding and online visibility",
      "Basic SEO and website promotion",
    ],
  },
  {
    title: "CREATIVE CONTENT & BRAND DEVELOPMENT",
    icon: Palette,
    items: [
      "Graphic design and promotional materials",
      "Photography and photo editing",
      "Video editing and short-form video production",
      "Marketing campaigns and visual storytelling",
      "Brand consistency and creative direction",
    ],
  },
  {
    title: "LEADERSHIP & BUSINESS OPERATIONS",
    icon: Users,
    items: [
      "Project coordination and execution",
      "Team collaboration and task coordination",
      "Customer relationship management",
      "Sales support and customer communication",
      "Operational planning and problem-solving",
    ],
  },
  {
    title: "TECHNOLOGY & AI",
    icon: Lightbulb,
    items: [
      "ChatGPT and AI-assisted content development",
      "WordPress and website management",
      "HTML, CSS and JavaScript",
      "Digital productivity and collaboration tools",
      "Technology-driven marketing solutions",
    ],
  },
];

const experience = [
  {
    role: "OPERATIONS & PROJECT LEAD / MARKETING SUPPORT",
    company: "Hiigsi Tech Agency",
    dates: "2024 – 2026",
    icon: BriefcaseBusiness,
    items: [
      "Coordinated project activities and supported the promotion of digital products and services.",
      "Contributed to marketing communications, brand presentation, and customer-facing materials.",
      "Supported the coordination of operational activities and project delivery.",
      "Assisted in aligning digital product presentation with customer needs and business objectives.",
    ],
  },
  {
    role: "MARKETING & SALES OFFICER",
    company: "Hiigsi Tech",
    dates: "2022 – 2024",
    icon: Megaphone,
    items: [
      "Supported marketing and sales activities to promote company services and strengthen customer relationships.",
      "Assisted in preparing promotional materials and communicating service value to potential customers.",
      "Contributed to customer engagement, sales-related activities, and brand visibility.",
      "Supported the development and maintenance of a professional customer-facing presence.",
    ],
  },
  {
    role: "OPERATIONS COORDINATOR / CUSTOMER SERVICE",
    company: "Gargaar Group / Gargaar Shipping & Logistics",
    dates: "2024 – 2025",
    icon: Building2,
    items: [
      "Coordinated daily operational activities and supported efficient service delivery.",
      "Managed customer inquiries and supported professional communication.",
      "Assisted with customer follow-ups, service coordination, and sales-related activities.",
      "Contributed to maintaining positive customer relationships and service standards.",
    ],
  },
  {
    role: "FREELANCE DIGITAL BRANDING, DESIGN & VIDEO EDITING",
    company: "Freelance Projects",
    dates: "2021 – Present",
    icon: Camera,
    items: [
      "Developed digital branding and graphic design materials for promotional and communication purposes.",
      "Created and edited visual content, including photographs, videos, and social media materials.",
      "Supported digital marketing and online brand presentation projects.",
      "Applied creative and technical skills to develop engaging digital communication materials.",
    ],
  },
];

const projects = [
  {
    name: "ArdayCaawiye",
    description: "Educational application and digital content initiative.",
    type: "EDUCATION",
  },
  {
    name: "GuriUp",
    description: "Real-estate booking platform.",
    type: "REAL ESTATE",
  },
  {
    name: "Hantikaab",
    description: "POS/ERP product concept.",
    type: "BUSINESS TECHNOLOGY",
  },
  {
    name: "SLNTV",
    description: "Digital media application concept.",
    type: "DIGITAL MEDIA",
  },
  {
    name: "Healthcare Applications",
    description: "Hospital management and appointment management solutions.",
    type: "HEALTHCARE",
  },
];

const education = [
  {
    name: "GOLLIS UNIVERSITY",
    qualification: "Bachelor's Degree in Software Engineering",
    dates: "2023 – 2026",
    result: "CGPA: 3.36 / 4.00",
  },
  {
    name: "TISQAAD COMPUTER COLLEGE",
    qualification:
      "Diploma in Information and Communication Technology (ICT)",
    dates: "2021 – 2022",
    result: "GPA: 3.4",
  },
  {
    name: "HAMDAN SCHOOLS",
    qualification: "Secondary Education",
    dates: "2018 – 2021",
    result: "",
  },
];

const certifications = [
  "Google Digital Marketing & E-commerce",
  "Meta Social Media Marketing",
  "Adobe Design Fundamentals",
  "Microsoft IT Support Specialist",
  "Google Cybersecurity",
  "IBM Full Stack Software Developer",
];

const languages = [
  { name: "Somali", level: "Native", icon: "SO" },
  { name: "English", level: "", icon: "EN" },
  { name: "Arabic", level: "", icon: "AR" },
];

const interests = [
  "Marketing Strategy",
  "Brand Development",
  "Digital Advertising",
  "Customer Acquisition",
  "Creative Direction",
  "Business Growth",
  "AI-Powered Marketing",
];

// --------------------------------------------------
// REUSABLE COMPONENTS
// --------------------------------------------------

function SectionTitle({
  icon: Icon,
  children,
}: {
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <div className="mb-5 flex h-[34px] items-center gap-2">
      <div className="flex h-[32px] shrink-0 items-center gap-2 rounded-lg bg-[#F2EDF8] px-3 text-[11px] font-extrabold tracking-wide text-[#30263B]">
        <Icon size={16} strokeWidth={2.4} className="text-[#65439A]" />
        {children}
      </div>

      <div className="h-[2px] min-w-[10px] flex-1 bg-[#65439A]" />
    </div>
  );
}

function PageHeader({
  page,
}: {
  page: string;
}) {
  return (
    <header className="relative -mx-[34px] mb-7 flex h-[78px] flex-col items-center justify-center border-b-[3px] border-[#65439A] bg-[#F2EDF8] px-8 text-center">
      <h1 className="text-[30px] font-black leading-tight tracking-[-1px] text-[#30263B]">
        MUBARIK OSMAN{" "}
        <span className="text-[#65439A]">ABDI</span>
      </h1>

      <p className="mt-1 text-[8px] font-bold tracking-[2px] text-[#777080]">
        MARKETING MANAGER | DIGITAL MARKETING | BRAND STRATEGY
      </p>

      <span className="absolute bottom-2 right-[35px] text-[8px] font-bold text-[#8B6BB5]">
        {page} / 03
      </span>
    </header>
  );
}

function BulletList({
  items,
}: {
  items: string[];
}) {
  return (
    <ul className="space-y-[5px]">
      {items.map((item, index) => (
        <li
          key={index}
          className="flex gap-2 text-[9.5px] leading-[1.5] text-[#57505D]"
        >
          <span className="mt-[5px] h-[5px] w-[5px] shrink-0 rounded-full bg-[#8B6BB5]" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function ContactItem({
  icon: Icon,
  children,
}: {
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icon
        size={14}
        strokeWidth={2.5}
        className="shrink-0 text-[#65439A]"
      />
      <span className="min-w-0 break-words text-[9px] leading-[1.45] text-[#494251]">
        {children}
      </span>
    </div>
  );
}

function PageFooter({
  page,
}: {
  page: string;
}) {
  return (
    <footer className="absolute bottom-5 left-[34px] right-[34px] flex justify-between border-t border-[#E5DDEE] pt-2 text-[8px] font-medium tracking-wide text-[#928A9A]">
      
      
    </footer>
  );
}

function SmallTag({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <span className="inline-flex items-center rounded-md border border-[#E5DDEE] bg-[#F9F7FC] px-2.5 py-1.5 text-[9px] font-bold text-[#51445F]">
      {children}
    </span>
  );
}

// --------------------------------------------------
// MAIN PAGE
// --------------------------------------------------

export default function CVTemplatePage() {
  const cvRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [photo, setPhoto] = useState<string | null>(null);
  const [photoName, setPhotoName] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [pdfError, setPdfError] = useState("");

  // -----------------------------------------------
  // LOCAL PHOTO UPLOAD
  // -----------------------------------------------

  function handlePhotoUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setPdfError("Please select a valid image file.");
      return;
    }

    if (file.size > 8 * 1024 * 1024) {
      setPdfError("Your image must be smaller than 8 MB.");
      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPhoto(reader.result);
        setPhotoName(file.name);
        setPdfError("");
      }
    };

    reader.onerror = () => {
      setPdfError("The selected photograph could not be loaded.");
    };

    reader.readAsDataURL(file);
  }

  function removePhoto() {
    setPhoto(null);
    setPhotoName("");

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  // -----------------------------------------------
  // WAIT FOR IMAGES BEFORE PDF EXPORT
  // -----------------------------------------------

  async function waitForImages(container: HTMLElement) {
    const images = Array.from(
      container.querySelectorAll("img")
    );

    await Promise.all(
      images.map(async (img) => {
        if (img.complete && img.naturalWidth > 0) {
          if (img.decode) {
            await img.decode().catch(() => undefined);
          }
          return;
        }

        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        });
      })
    );
  }

  // -----------------------------------------------
  // DOWNLOAD PDF
  // Uses html2canvas-pro for modern CSS colours
  // -----------------------------------------------

  async function downloadPDF() {
    if (!cvRef.current || downloading) return;

    setDownloading(true);
    setPdfError("");

    try {
      // Load dependencies only when needed.
      const [{ default: html2canvas }, { jsPDF }] =
        await Promise.all([
          import("html2canvas-pro"),
          import("jspdf"),
        ]);

      await document.fonts.ready;

      await waitForImages(cvRef.current);

      const pages = Array.from(
        cvRef.current.querySelectorAll<HTMLElement>(
          "[data-pdf-page]"
        )
      );

      if (pages.length !== 3) {
        throw new Error(
          `Expected 3 CV pages, but found ${pages.length}.`
        );
      }

      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
        compress: true,
        precision: 12,
      });

      pdf.setProperties({
        title: "Mubarik Osman Abdi - Marketing Manager CV",
        subject: "Professional Marketing and Digital Communications CV",
        author: "Mubarik Osman Abdi",
        creator: "CV Template",
      });

      for (let index = 0; index < pages.length; index++) {
        const page = pages[index];

        const canvas = await html2canvas(page, {
          scale: 2.5,
          backgroundColor: "#FFFFFF",
          useCORS: true,
          allowTaint: false,
          logging: false,
          imageTimeout: 20000,
          width: 794,
          height: 1123,
          windowWidth: 1200,
          scrollX: 0,
          scrollY: 0,
          removeContainer: true,
        });

        if (!canvas.width || !canvas.height) {
          throw new Error(
            `Page ${index + 1} produced an empty image.`
          );
        }

        const imageData = canvas.toDataURL(
          "image/jpeg",
          0.96
        );

        if (index > 0) {
          pdf.addPage("a4", "portrait");
        }

        pdf.addImage(
          imageData,
          "JPEG",
          0,
          0,
          210,
          297,
          `cv-page-${index + 1}`,
          "FAST"
        );

        // Release the high-resolution canvas memory.
        canvas.width = 1;
        canvas.height = 1;
      }

      pdf.save("Mubarik-Osman-Abdi-Marketing-CV.pdf");
    } catch (error) {
      console.error("PDF generation error:", error);

      const message =
        error instanceof Error
          ? error.message
          : "Unknown PDF export error.";

      setPdfError(
        `Direct PDF download failed: ${message} Use Print / Save PDF as a fallback.`
      );
    } finally {
      setDownloading(false);
    }
  }

  // -----------------------------------------------
  // PRINT / SAVE AS PDF FALLBACK
  // -----------------------------------------------

  function printCV() {
    window.print();
  }

  // -----------------------------------------------
  // USER INTERFACE
  // -----------------------------------------------

  return (
    <main className="min-h-screen bg-[#F0ECF4] px-3 py-7 font-sans sm:px-6">

      {/* TOOLBAR */}

      <div className="cv-toolbar mx-auto mb-6 flex max-w-[920px] flex-wrap items-center justify-between gap-4">

        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#65439A] text-white shadow-md">
            <FileText size={23} />
          </div>

          <div>
            <h2 className="text-sm font-black text-[#30263B]">
              Professional CV
            </h2>

            <p className="text-[11px] text-[#777080]">
              Marketing Manager · A4 · Three Pages
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={handlePhotoUpload}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-2 rounded-lg border border-[#D8CBE5] bg-white px-4 py-3 text-xs font-bold text-[#65439A] transition hover:bg-[#F2EDF8]"
          >
            <ImagePlus size={16} />
            Upload Photo
          </button>

          <button
            type="button"
            onClick={printCV}
            className="flex items-center gap-2 rounded-lg border border-[#D8CBE5] bg-white px-4 py-3 text-xs font-bold text-[#65439A] transition hover:bg-[#F2EDF8]"
          >
            <Printer size={16} />
            Print / Save PDF
          </button>

          <button
            type="button"
            onClick={downloadPDF}
            disabled={downloading}
            className="flex items-center gap-2 rounded-lg bg-[#65439A] px-5 py-3 text-xs font-bold text-white shadow-lg transition hover:bg-[#503278] disabled:cursor-wait disabled:opacity-60"
          >
            {downloading ? (
              <LoaderCircle size={16} className="animate-spin" />
            ) : (
              <Download size={16} />
            )}

            {downloading ? "Preparing PDF..." : "Download PDF"}
          </button>
        </div>
      </div>

      {/* PHOTO INFORMATION */}

      {photoName && (
        <div className="cv-toolbar mx-auto mb-4 flex max-w-[794px] items-center justify-between gap-3 rounded-lg border border-[#E5DDEE] bg-white px-4 py-3 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-[#65439A]">
            <CheckCircle2 size={16} />
            <span className="truncate">
              Photo uploaded: {photoName}
            </span>
          </div>

          <button
            type="button"
            onClick={removePhoto}
            className="flex shrink-0 items-center gap-1 font-bold text-red-500"
          >
            <X size={14} />
            Remove
          </button>
        </div>
      )}

      {/* ERROR MESSAGE */}

      {pdfError && (
        <div className="cv-toolbar mx-auto mb-4 flex max-w-[794px] items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[11px] leading-5 text-red-700">
          <span className="font-bold">!</span>
          <span>{pdfError}</span>
        </div>
      )}

      {/* CV DOCUMENT */}

      <div className="cv-preview mx-auto w-full overflow-x-auto pb-8">

        <div
          ref={cvRef}
          className="mx-auto flex w-[794px] flex-col gap-8"
        >

          {/* ======================================== */}
          {/* PAGE 1: PROFILE AND CORE COMPETENCIES */}
          {/* ======================================== */}

          <article
            data-pdf-page
            className="cv-page relative h-[1123px] w-[794px] min-w-[794px] overflow-hidden bg-white px-[34px] pt-[30px] shadow-[0_15px_35px_rgba(48,38,59,0.18)]"
          >

            <PageHeader page="01" />

            {/* PROFILE */}

            <section className="mb-5 grid grid-cols-[132px_1fr] gap-6 px-2">

              <div className="relative flex h-[145px] w-[132px] items-center justify-center overflow-hidden rounded-xl border-l-[4px] border-[#65439A] bg-[#F2EDF8]">

                {photo ? (
                  <img
                    src={photo}
                    alt="Mubarik Osman Abdi"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center text-[#65439A]">
                    <UserRound size={53} strokeWidth={1.2} />
                    <span className="mt-2 text-[8px] font-bold tracking-wide">
                      YOUR PHOTO
                    </span>
                  </div>
                )}

                <div className="absolute right-0 top-0 h-full w-[5px] bg-[#8B6BB5]/20" />
              </div>

              <div>
                <SectionTitle icon={UserRound}>
                  PROFESSIONAL PROFILE
                </SectionTitle>

                <p className="text-[9.5px] leading-[1.55] text-[#57505D]">
                  Results-oriented Marketing and Digital Communications
                  Professional with experience in marketing and sales,
                  digital brand development, social media management,
                  content creation, customer engagement, and business
                  operations. Skilled in developing promotional materials,
                  coordinating marketing activities, supporting sales
                  initiatives, and strengthening brand visibility across
                  digital platforms.
                </p>

                <p className="mt-2 text-[9.5px] leading-[1.55] text-[#57505D]">
                  Combines practical marketing experience with expertise
                  in graphic design, photography, video editing, web
                  technologies, and emerging AI tools. Brings a strategic
                  and creative approach to marketing, with the ability
                  to coordinate teams, manage projects, understand
                  customer needs, and support business growth through
                  effective digital communication and brand positioning.
                </p>
              </div>
            </section>

            {/* CONTACT STRIP */}

            <section className="-mx-[34px] mb-6 grid grid-cols-2 gap-x-6 gap-y-3 bg-[#F2EDF8] px-[43px] py-4">

              <ContactItem icon={MapPin}>
                Hargeisa, Somaliland
              </ContactItem>

              <ContactItem icon={Phone}>
                +252 63 322 7084
              </ContactItem>

              <ContactItem icon={Mail}>
                mier372@gmail.com
              </ContactItem>

              <ContactItem icon={Globe}>
                mubarikosman.com
              </ContactItem>

              

            </section>

            {/* CORE COMPETENCIES */}

            <section>
              <SectionTitle icon={Sparkles}>
                CORE COMPETENCIES
              </SectionTitle>

              <div className="grid grid-cols-2 gap-x-7 gap-y-5">

                {competencies.map((group, index) => {
                  const Icon = group.icon;

                  return (
                    <div
                      key={group.title}
                      className={index === 4 ? "col-span-2" : ""}
                    >

                      <div className="mb-2 flex items-center gap-2 border-b border-[#E5DDEE] pb-2">

                        <Icon
                          size={15}
                          className="shrink-0 text-[#65439A]"
                        />

                        <h3 className="text-[9px] font-black leading-[1.4] tracking-wide text-[#30263B]">
                          {group.title}
                        </h3>
                      </div>

                      <BulletList items={group.items} />

                    </div>
                  );
                })}

              </div>
            </section>

            <PageFooter page="01" />
          </article>

          {/* ======================================== */}
          {/* PAGE 2: EXPERIENCE AND PROJECTS */}
          {/* ======================================== */}

          <article
            data-pdf-page
            className="cv-page relative h-[1123px] w-[794px] min-w-[794px] overflow-hidden bg-white px-[34px] pt-[30px] shadow-[0_15px_35px_rgba(48,38,59,0.18)]"
          >

            <PageHeader page="02" />

            {/* EXPERIENCE */}

            <section>

              <SectionTitle icon={BriefcaseBusiness}>
                PROFESSIONAL EXPERIENCE
              </SectionTitle>

              <div className="ml-2 border-l border-[#E5DDEE] pl-6">

                {experience.map((job, index) => {
                  const Icon = job.icon;

                  return (
                    <div
                      key={job.role}
                      className="relative mb-6"
                    >

                      <span className="absolute -left-[29px] top-1 flex h-5 w-5 items-center justify-center rounded-md bg-[#F2EDF8]">
                        <Icon
                          size={12}
                          className="text-[#65439A]"
                        />
                      </span>

                      <div className="flex items-start justify-between gap-3">

                        <h3 className="max-w-[570px] text-[10.5px] font-black leading-[1.45] text-[#30263B]">
                          {job.role}
                        </h3>

                        <span className="shrink-0 rounded-md bg-[#F2EDF8] px-2.5 py-1 text-[8px] font-bold text-[#65439A]">
                          {job.dates}
                        </span>
                      </div>

                      <p className="mb-2 mt-1 text-[9.5px] font-bold tracking-[1px] text-[#8B6BB5]">
                        {job.company}
                      </p>

                      <BulletList items={job.items} />

                    </div>
                  );
                })}

              </div>
            </section>

            {/* PROJECTS */}

            <section className="mt-2">

              <SectionTitle icon={FolderKanban}>
                SELECTED DIGITAL & BUSINESS PROJECTS
              </SectionTitle>

              <div className="grid grid-cols-2 gap-3">

                {projects.map((project, index) => (
                  <div
                    key={project.name}
                    className="rounded-lg border border-[#E5DDEE] bg-[#F9F7FC] p-3"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">

                      <h3 className="text-[10px] font-black text-[#30263B]">
                        {project.name}
                      </h3>

                      <span className="rounded bg-[#F2EDF8] px-2 py-1 text-[7px] font-bold tracking-wide text-[#65439A]">
                        {project.type}
                      </span>
                    </div>

                    <p className="text-[9px] leading-[1.5] text-[#57505D]">
                      {project.description}
                    </p>
                  </div>
                ))}

              </div>
            </section>

            {/* EXPERIENCE SUMMARY LINE */}

            <section className="mt-6 rounded-lg bg-[#F2EDF8] p-4">

              <div className="flex items-center gap-2">
                <Target size={17} className="text-[#65439A]" />

                <h3 className="text-[10px] font-black text-[#30263B]">
                  PROFESSIONAL FOCUS
                </h3>
              </div>

              <p className="mt-2 text-[9px] leading-[1.55] text-[#57505D]">
                Marketing management, digital brand development,
                business growth, customer engagement, creative
                communication and technology-driven marketing solutions.
              </p>
            </section>

            <PageFooter page="02" />
          </article>

          {/* ======================================== */}
          {/* PAGE 3: EDUCATION, CERTIFICATES, LANGUAGES */}
          {/* ======================================== */}

          <article
            data-pdf-page
            className="cv-page relative h-[1123px] w-[794px] min-w-[794px] overflow-hidden bg-white px-[34px] pt-[30px] shadow-[0_15px_35px_rgba(48,38,59,0.18)]"
          >

            <PageHeader page="03" />

            {/* EDUCATION */}

            <section>

              <SectionTitle icon={GraduationCap}>
                EDUCATION
              </SectionTitle>

              <div className="ml-2 border-l border-[#E5DDEE] pl-6">

                {education.map((item) => (
                  <div
                    key={item.name}
                    className="relative mb-7"
                  >

                    <span className="absolute -left-[29px] top-1 h-2 w-2 rounded-sm bg-[#65439A]" />

                    <div className="flex items-start justify-between gap-3">
                      <h3 className="text-[10.5px] font-black text-[#30263B]">
                        {item.name}
                      </h3>

                      <span className="shrink-0 text-[9px] font-bold text-[#65439A]">
                        {item.dates}
                      </span>
                    </div>

                    <p className="mb-2 mt-2 text-[10px] text-[#57505D]">
                      {item.qualification}
                    </p>

                    {item.result && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#F2EDF8] px-3 py-1.5 text-[9px] font-bold text-[#65439A]">
                        <CheckCircle2 size={12} />
                        {item.result}
                      </span>
                    )}

                  </div>
                ))}

              </div>
            </section>

            {/* CERTIFICATIONS */}

            <section className="mt-7">

              <SectionTitle icon={Award}>
                PROFESSIONAL CERTIFICATIONS & TRAINING
              </SectionTitle>

              <div className="grid grid-cols-2 gap-x-6 gap-y-3">

                {certifications.map((cert, index) => (
                  <div
                    key={cert}
                    className="flex min-h-[49px] items-center gap-3 rounded-lg border border-[#E5DDEE] bg-[#F9F7FC] px-3 py-2"
                  >

                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#65439A] text-[9px] font-black text-white">
                      {String(index + 1).padStart(2, "0")}
                    </span>

                    <span className="text-[9px] font-bold leading-[1.45] text-[#37313E]">
                      {cert}
                    </span>

                  </div>
                ))}

              </div>
            </section>

            {/* LANGUAGES */}

            <section className="mt-8">

              <SectionTitle icon={Languages}>
                LANGUAGES
              </SectionTitle>

              <div className="grid grid-cols-3 gap-4">

                {languages.map((language) => (
                  <div
                    key={language.name}
                    className="flex items-center gap-3 rounded-lg border border-[#E5DDEE] bg-[#F9F7FC] p-3"
                  >

                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#65439A] text-[11px] font-black text-white">
                      {language.icon}
                    </div>

                    <div>
                      <h3 className="text-[10px] font-black text-[#30263B]">
                        {language.name}
                      </h3>

                      {language.level && (
                        <p className="mt-1 text-[9px] font-medium text-[#8B6BB5]">
                          {language.level}
                        </p>
                      )}
                    </div>

                  </div>
                ))}

              </div>
            </section>

            {/* PROFESSIONAL INTERESTS */}

            <section className="mt-8">

              <SectionTitle icon={Sparkles}>
                PROFESSIONAL INTERESTS
              </SectionTitle>

              <div className="flex flex-wrap gap-2">

                {interests.map((interest) => (
                  <SmallTag key={interest}>
                    {interest}
                  </SmallTag>
                ))}

              </div>
            </section>

            {/* WEBSITE / CONTACT */}

            <section className="mt-9 rounded-xl bg-[#65439A] px-5 py-5 text-white">

              <div className="flex items-center justify-between">

                <div>
                  <p className="text-[8px] font-bold tracking-[2px] text-white/75">
                    CONNECT PROFESSIONALLY
                  </p>

                  <h3 className="mt-1 text-[17px] font-black">
                    MUBARIK OSMAN ABDI
                  </h3>

                  <p className="mt-1 text-[9px] text-white/80">
                    Marketing Manager | Digital Communications

                    
                  </p>
                </div>

                <Globe size={34} strokeWidth={1.5} className="text-white/80" />

              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-white/20 pt-3 text-[9px]">
                <Globe size={13} />
                mubarikosman.com
              </div>

            </section>

            <PageFooter page="03" />
          </article>

        </div>
      </div>

      {/* INSTRUCTIONS */}

      <div className="cv-toolbar mx-auto mt-3 flex max-w-[794px] items-start gap-3 rounded-lg border border-[#E5DDEE] bg-white p-4">

        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F2EDF8] text-[#65439A]">
          <ImagePlus size={18} />
        </div>

        <div>
          <h3 className="text-xs font-bold text-[#30263B]">
            Customize your CV
          </h3>

          <p className="mt-1 text-[10px] leading-5 text-[#777080]">
            Upload a photograph from your computer, preview the three
            A4 pages, and download your CV as a PDF. The print option
            provides an alternative through your browser&apos;s Save as PDF.
          </p>
        </div>

      </div>

      {/* PRINT FALLBACK STYLES */}

      <style jsx global>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 0;
          }

          html,
          body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }

          .cv-toolbar {
            display: none !important;
          }

          .cv-preview {
            display: block !important;
            width: 210mm !important;
            margin: 0 !important;
            padding: 0 !important;
            overflow: visible !important;
          }

          .cv-preview > div {
            display: block !important;
            width: 210mm !important;
            gap: 0 !important;
            margin: 0 !important;
          }

          .cv-page {
            width: 210mm !important;
            min-width: 210mm !important;
            height: 297mm !important;
            margin: 0 !important;
            box-shadow: none !important;
            break-after: page !important;
            page-break-after: always !important;
          }

          .cv-page:last-child {
            break-after: auto !important;
            page-break-after: auto !important;
          }
        }
      `}</style>

    </main>
  );
}
