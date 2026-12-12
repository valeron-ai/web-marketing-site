import type { NextConfig } from "next";

const replayOrigin = "https://valeron-hole-12.brandonmaseda.chatgpt.site";
const replayRobotsHeaders = [
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      { source: "/12", headers: replayRobotsHeaders },
      { source: "/12/:path+", headers: replayRobotsHeaders },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/", destination: "/index.html" },
        { source: "/12", destination: replayOrigin + "/" },
        { source: "/12/:path+", destination: replayOrigin + "/12/:path+" },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
