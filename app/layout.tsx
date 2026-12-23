import type { Metadata } from "next";
import { Inter, Playfair_Display } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const playfair = Playfair_Display({
  subsets: ["latin"],
  variable: "--font-playfair",
  display: "swap",
});

export const metadata: Metadata = {
  title: "WeaveVision AI STUDIO — AI Textile & Fashion Studio",
  description:
    "Transform textile and fashion ideas into premium visual experiences with WeaveVision AI STUDIO.",
  applicationName: "WeaveVision AI STUDIO",
  appleWebApp: {
    capable: true,
    title: "WeaveVision AI STUDIO",
    statusBarStyle: "black-translucent",
  },
};

const themeScript = `
(function () {
  try {
    var stored = localStorage.getItem('woven-theme');
    var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    var dark = stored ? stored === 'dark' : false && prefersDark;
    if (dark) document.documentElement.classList.add('dark');
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={`${inter.variable} ${playfair.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
