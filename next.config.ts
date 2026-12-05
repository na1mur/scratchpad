import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  // The sandbox worker (src/lib/ai/pipeline/sandbox.ts) requires quickjs-emscripten from an eval'd string, which
  // file tracing can't see; without this, deployed functions lack it and every sandbox run fails.
  outputFileTracingIncludes: {
    "/*": [
      "./node_modules/quickjs-emscripten/**/*",
      "./node_modules/quickjs-emscripten-core/**/*",
      "./node_modules/@jitl/**/*",
    ],
  },
};

export default nextConfig;
