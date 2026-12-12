import "@fontsource-variable/inter";
import "@/styles/globals.css";
import "highlight.js/styles/github-dark.css";
import Providers from "@/components/Providers";

export const metadata = { title: "Nova AI", description: "Your AI assistant with RAG and agents" };
export const viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className="font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
