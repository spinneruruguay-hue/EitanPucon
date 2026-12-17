/** @type {import('next').NextConfig} */
const nextConfig = {
  // La pagina principal (eitanpucon.com) muestra la pagina nueva (public/nuevo.html).
  // El inicio anterior sigue disponible en /anterior-9fa67f91 (link privado).
  // /agencias ahora lleva a /partners (el portal de agencias)
  async redirects() {
    return [{ source: "/agencias", destination: "/partners", permanent: false }, { source: "/miluz", destination: "/#mi-luz", permanent: false }, { source: "/mi-luz", destination: "/#mi-luz", permanent: false }, { source: "/myplan", destination: "/en.html#mi-luz", permanent: false }, { source: "/hostels", destination: "/hostel", permanent: false }];
  },
  async rewrites() {
    return {
      beforeFiles: [{ source: "/", destination: "/nuevo.html" }, { source: "/partners", destination: "/agencias.html" }, { source: "/luz", destination: "/luz.html" }, { source: "/bariloche", destination: "/bariloche.html" }, { source: "/mendoza", destination: "/mendoza.html" }, { source: "/viaje", destination: "/viaje.html" }, { source: "/ventas", destination: "/agencias.html" }, { source: "/hostel", destination: "/hostel.html" }, { source: "/hostel-en", destination: "/hostel-en.html" }, { source: "/reservas", destination: "/reservas.html" }],
    };
  },
};

export default nextConfig;
