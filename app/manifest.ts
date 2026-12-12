import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "猫猫钱包",
    short_name: "猫猫钱包",
    lang: "zh-CN",
    start_url: "/",
    display: "standalone",
    background_color: "#FFF8FB",
    theme_color: "#FFF0F6",
    icons: [
      { src: "/guardian-cat-app.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/guardian-cat-192.png", sizes: "192x192", type: "image/png" },
      { src: "/guardian-cat-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
