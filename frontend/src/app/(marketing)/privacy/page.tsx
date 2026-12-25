import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy", description: "What NexusAI records about visits and how it is used." };

const SECTIONS: { heading: string; body: string[] }[] = [
  {
    heading: "Visit statistics",
    body: [
      "To see how many people use NexusAI and on which devices, the site records anonymous page views: the page, the day, phone, tablet or computer, the operating system and browser, the country (from Cloudflare) and the site that linked to the visit, such as LinkedIn or Google.",
      "The IP address is never stored. The server turns the IP address and browser type into a one-way code that cannot be turned back into the address, and keeps only that code, so it can count unique visitors.",
      "No cookies are used for this and nothing is shared with advertising or analytics companies. A random id kept in your browser tab groups the pages of one visit and is forgotten when the tab closes.",
      "If your browser sends Do Not Track or Global Privacy Control, nothing is recorded. Page-view records are deleted after 180 days.",
    ],
  },
  {
    heading: "Your account",
    body: [
      "When you create an account, NexusAI stores your name, email address and a one-way hash of your password. Documents, questions and incidents you add are stored for your workspace only.",
      "Your email address is used to sign you in and to send password-reset links and sign-in codes when you ask for them. When you sign up, a code is emailed to confirm the address is yours; no account is created until it is entered, and unconfirmed sign-ups are deleted after 24 hours.",
      "To stop automated sign-ups, the sign-up page uses Cloudflare Turnstile, which checks your browser for signs of automation. Cloudflare processes that check under its Turnstile privacy terms (cloudflare.com/turnstile-privacy-policy).",
    ],
  },
  {
    heading: "Cookies",
    body: ["NexusAI uses one cookie: the session cookie that keeps you signed in. It cannot be read by JavaScript and is removed when you sign out."],
  },
];

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-5 pt-28 pb-16 sm:pt-32">
      <h1 className="text-3xl font-semibold tracking-[-0.02em] text-fg sm:text-4xl">Privacy</h1>
      <p className="mt-3 text-sm text-fg-muted">What NexusAI records when you visit and use it.</p>
      <div className="mt-10 space-y-10">
        {SECTIONS.map((s) => (
          <section key={s.heading} className="space-y-3">
            <h2 className="text-lg font-semibold text-fg">{s.heading}</h2>
            {s.body.map((p) => (
              <p key={p.slice(0, 32)} className="text-[15px] leading-7 text-fg-muted">
                {p}
              </p>
            ))}
          </section>
        ))}
      </div>
    </main>
  );
}
