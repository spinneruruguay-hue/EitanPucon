import type { Metadata } from "next";
import HomePage from "../page";

// Copia del inicio anterior del sitio, en un link privado (no se indexa en Google).
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default HomePage;
