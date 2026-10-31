/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // OpenCV's WebAssembly build is ~10 MB of JS; load it at runtime on the server instead of bundling it.
  serverExternalPackages: ["@techstark/opencv-js"],
  async headers() {
    return [{ source: "/(.*)", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, { key: "X-Frame-Options", value: "DENY" }] }];
  },
};
export default nextConfig;
