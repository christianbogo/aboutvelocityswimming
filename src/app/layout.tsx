import type { Metadata, Viewport } from "next";
import { Inter, Outfit, Bebas_Neue } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/features/auth/AuthProvider";
import SiteAccount from "@/components/shared/SiteAccount";
import Header from "@/components/Header";
import NavigationScroll from "@/components/NavigationScroll";
import ToolsAccessGate from "@/components/shared/ToolsAccessGate";
import UpdateNotice from "@/components/UpdateNotice";
import { APP_VERSION } from "@/lib/app-version";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-outfit",
  display: "swap",
});

const bebas = Bebas_Neue({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-bebas",
  display: "swap",
  preload: false,
});

export const viewport: Viewport = {
  // A single tag lets the saved theme override the system preference reliably.
  themeColor: "#FFFFFF",
  viewportFit: "cover",
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  applicationName: "Velocity Swimming",
  appleWebApp: {
    capable: true,
    title: "Velocity",
    statusBarStyle: "default",
  },
  metadataBase: new URL("https://aboutvelocityswimming.com"),
  title: "Velocity Swimming | Wenatchee Valley",
  description:
    "Fostering excellence, resilience, and community from learn-to-swim to masters in North Central Washington.",
  keywords: [
    "Velocity Swimming",
    "Wenatchee Valley",
    "Swim Team",
    "Swimming",
    "North Central Washington",
    "Learn to swim",
    "Masters swimming",
    "Competitive swimming",
  ],
  openGraph: {
    title: "Velocity Swimming | Wenatchee Valley",
    description:
      "Fostering excellence, resilience, and community from learn-to-swim to masters in North Central Washington.",
    url: "https://aboutvelocityswimming.com",
    siteName: "Velocity Swimming",
    locale: "en_US",
    type: "website",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "Velocity Swimming",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/opengraph-image"],
    title: "Velocity Swimming | Wenatchee Valley",
    description:
      "Fostering excellence, resilience, and community from learn-to-swim to masters in North Central Washington.",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${outfit.variable} ${bebas.variable}`}
      suppressHydrationWarning
    >
      <head>
        <meta name="app-version" content={APP_VERSION} />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var stored = localStorage.getItem('velocity-theme') || localStorage.getItem('theme') || 'system';
                  localStorage.setItem('velocity-theme',stored);
                  var systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                  var theme = stored === 'system' ? (systemDark ? 'dark' : 'light') : stored;
                  document.documentElement.setAttribute('data-theme', theme);
                  document.documentElement.setAttribute('data-theme-preference', stored);

                  var metaTheme = document.querySelector('meta[name="theme-color"]');
                  if (metaTheme) {
                    metaTheme.setAttribute('content', theme === 'dark' ? '#102638' : '#FFFFFF');
                  }

                  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function(e) {
                    var curPref = localStorage.getItem('velocity-theme') || localStorage.getItem('theme') || 'system';
                    if (curPref === 'system') {
                      var newTheme = e.matches ? 'dark' : 'light';
                      document.documentElement.setAttribute('data-theme', newTheme);
                      if (metaTheme) {
                        metaTheme.setAttribute('content', newTheme === 'dark' ? '#102638' : '#FFFFFF');
                      }
                    }
                  });
                } catch (e) {}
              })();
            `,
          }}
        />
      </head>
      <body>
        <NavigationScroll />
        <UpdateNotice />
        <AuthProvider>
          <Header />
          <SiteAccount />
          <ToolsAccessGate>{children}</ToolsAccessGate>
        </AuthProvider>
      </body>
    </html>
  );
}
