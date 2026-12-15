/** @type {import('next').NextConfig} */
const nextConfig = {
  // La pagina principal (eitanpucon.com) muestra la pagina nueva (public/nuevo.html).
  // El inicio anterior sigue disponible en /anterior-9fa67f91 (link privado).
  async rewrites() {
    return {
      beforeFiles: [{ source: "/", destination: "/nuevo.html" }, { source: "/agencias", destination: "/agencias.html" }, { source: "/partners", destination: "/agencias.html" }, { source: "/luz", destination: "/luz.html" }],
    };
  },
};

export default nextConfig;
